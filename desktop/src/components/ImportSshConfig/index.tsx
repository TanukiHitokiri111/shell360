import {
  Button,
  Card,
  Checkbox,
  Dialog,
  DropdownMenu,
  Flex,
  Select,
  Table,
  Text,
  TextField,
} from "@radix-ui/themes";
import { readSshConfig, type SshConfigHost } from "bridge/core";
import {
  AuthenticationMethod,
  addHost,
  getHosts,
  type Host,
} from "bridge/data";
import { open } from "bridge/dialog";
import { Fragment, useRef, useState } from "react";
import {
  DEFAULT_TERMINAL_TYPE,
  getHostName,
  TextFieldPassword,
  useKeys,
} from "shared";
import useMessage from "@/hooks/useMessage";
import styles from "./index.module.less";

type Candidate = SshConfigHost;
type RowFields = Pick<Candidate, "name" | "hostname" | "port" | "username"> & {
  selected: boolean;
  route?: string;
  authentication?: AuthenticationMethod | "default";
  keyId?: string;
  password?: string;
};
type Row = Candidate &
  RowFields & {
    id: string;
    error?: string;
  };
type Preview = {
  file: string;
  skippedMatch: boolean;
  skippedUnknown: boolean;
  rows: Row[];
  existing: Host[];
};
const DIRECT = "direct";
const authenticationLabels = {
  [AuthenticationMethod.Password]: "Пароль",
  [AuthenticationMethod.PublicKey]: "Открытый ключ",
  [AuthenticationMethod.Certificate]: "Сертификат",
  [AuthenticationMethod.Agent]: "Агент SSH",
  [AuthenticationMethod.KeyboardInteractive]: "Интерактивный ввод",
};
const authenticationChoices = [
  AuthenticationMethod.Password,
  AuthenticationMethod.PublicKey,
  AuthenticationMethod.Agent,
  AuthenticationMethod.KeyboardInteractive,
];

function conflict(row: Candidate, hosts: Host[]) {
  const named = hosts.filter(
    (host) => host.name?.toLowerCase() === row.name.trim().toLowerCase(),
  );
  if (
    named.some(
      (host) =>
        host.hostname.toLowerCase() === row.hostname.trim().toLowerCase() &&
        host.port === row.port &&
        host.username === row.username.trim(),
    )
  )
    return "Уже импортирован";
  return named.length
    ? "Имя уже используется. Переименуйте для импорта."
    : undefined;
}

function authenticationRestriction(
  row: Candidate,
  method?: AuthenticationMethod,
) {
  if (method && row.disabledAuthentication?.includes(method)) {
    return `${row.name || row.hostname}: ${authenticationLabels[method]} отключён в конфигурации SSH`;
  }
}

function hasAvailableAuthentication(row: Candidate) {
  return authenticationChoices.some(
    (method) => !row.disabledAuthentication?.includes(method),
  );
}

export default function ImportSshConfig({
  refresh,
  dropdown,
}: {
  refresh: () => Promise<unknown>;
  dropdown?: boolean;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [defaultUser, setDefaultUser] = useState("");
  const [defaultMethod, setDefaultMethod] = useState<AuthenticationMethod>();
  const [defaultKeyId, setDefaultKeyId] = useState("");
  const [defaultPassword, setDefaultPassword] = useState("");
  const { data: keys = [] } = useKeys();
  const message = useMessage();

  async function chooseFile() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const file = await open({ multiple: false, directory: false });
      if (typeof file !== "string") return;
      const [{ hosts, skippedMatch, skippedUnknown }, existing] =
        await Promise.all([readSshConfig(file), getHosts()]);
      setDefaultUser("");
      setDefaultMethod(undefined);
      setDefaultKeyId("");
      setDefaultPassword("");
      setPreview({
        file,
        skippedMatch,
        skippedUnknown,
        existing,
        rows: hosts.map((row) => {
          const error = conflict(row, existing);
          return {
            ...row,
            id: row.name,
            selected:
              !error &&
              !skippedMatch &&
              !skippedUnknown &&
              !row.hostKeyAlias &&
              !row.skippedHostKeyOptions?.length &&
              !row.skippedConnectionOptions?.length &&
              !row.skippedRemoteCommand &&
              hasAvailableAuthentication(row),
            error,
          };
        }),
      });
    } catch (error) {
      message.error({
        message:
          typeof error === "object" && error && "message" in error
            ? String(error.message)
            : String(error),
      });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function updateRow(
    index: number,
    changes: Partial<RowFields> & Pick<Row, "error">,
  ) {
    setPreview(
      (current) =>
        current && {
          ...current,
          rows: current.rows.map((row, rowIndex) =>
            rowIndex === index ? { ...row, ...changes } : row,
          ),
        },
    );
  }

  function rowMethod(row: Row) {
    if (row.authentication === "default") return undefined;
    const suggested = row.suggestedAuthentication;
    return (
      row.authentication ??
      (suggested ? AuthenticationMethod[suggested] : undefined)
    );
  }

  function authenticationFor(row: Row) {
    const method = rowMethod(row);
    return {
      method: method ?? defaultMethod,
      keyId: method ? row.keyId : defaultKeyId,
      password: method ? row.password : defaultPassword,
    };
  }

  function authenticationSelect(
    value: AuthenticationMethod | "default" | "none",
    label: string,
    onChange: (value: string) => void,
    isDefault = false,
    disabledMethods?: AuthenticationMethod[],
  ) {
    return (
      <Select.Root
        size="2"
        value={value}
        disabled={busy}
        onValueChange={onChange}
      >
        <Select.Trigger
          className={styles.fullWidthControl}
          aria-label={label}
        />
        <Select.Content position="popper">
          <Select.Item value={isDefault ? "none" : "default"}>
            {isDefault ? "Не задано" : "По умолчанию"}
          </Select.Item>
          {authenticationChoices.map((method) => (
            <Select.Item
              key={method}
              value={method}
              disabled={disabledMethods?.includes(method)}
            >
              {authenticationLabels[method]}
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
    );
  }

  function savedKeyField(
    keyId: string | undefined,
    label: string,
    onChange: (keyId: string) => void,
    required: boolean,
  ) {
    const hasKey = keys.some((key) => key.id === keyId);
    if (!keys.length) {
      return (
        <Text
          size="2"
          color={required ? "amber" : "gray"}
          title="Добавьте ключ в разделе «Ключи» перед импортом с аутентификацией по ключу."
        >
          Нет сохранённых ключей
        </Text>
      );
    }
    return (
      <Select.Root
        value={hasKey ? keyId : ""}
        disabled={busy}
        onValueChange={onChange}
      >
        <Select.Trigger
          className={styles.fullWidthControl}
          aria-label={label}
          aria-invalid={required && !hasKey}
          color={required && !hasKey ? "amber" : undefined}
          placeholder="Выберите сохранённый ключ"
        />
        <Select.Content position="popper">
          {keys.map((key) => (
            <Select.Item key={key.id} value={key.id}>
              <span className={styles.credentialSummary} title={key.name}>
                {key.name}
              </span>
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
    );
  }

  function rowCredential(row: Row, index: number) {
    const method = rowMethod(row);
    const restriction = authenticationRestriction(row, method ?? defaultMethod);
    if (restriction) {
      return (
        <Text
          as="div"
          size="2"
          color={row.selected ? "amber" : "gray"}
          className={styles.credentialSummary}
          title={restriction}
        >
          Аутентификация отключена
        </Text>
      );
    }
    if (method === AuthenticationMethod.Password) {
      return (
        <TextFieldPassword
          aria-label={`Пароль для ${row.name}`}
          placeholder="Необязательный пароль"
          value={row.password}
          disabled={busy}
          fullWidth
          onChange={(event) =>
            updateRow(index, { password: event.target.value, error: undefined })
          }
        />
      );
    }
    if (method === AuthenticationMethod.PublicKey) {
      return savedKeyField(
        row.keyId,
        `Сохранённый ключ для ${row.name}`,
        (keyId) => updateRow(index, { keyId, error: undefined }),
        row.selected,
      );
    }

    let summary = "—";
    let missingKey = false;
    if (!method && defaultMethod) {
      const key = keys.find((key) => key.id === defaultKeyId);
      missingKey = defaultMethod === AuthenticationMethod.PublicKey && !key;
      summary =
        defaultMethod === AuthenticationMethod.PublicKey
          ? key
            ? `Открытый ключ · ${key.name}`
            : "Ключ по умолчанию не найден"
          : authenticationLabels[defaultMethod];
    }

    return (
      <Text
        as="div"
        size="2"
        color={row.selected && missingKey ? "amber" : "gray"}
        className={styles.credentialSummary}
        title={summary}
      >
        {summary}
      </Text>
    );
  }

  async function save() {
    if (!preview || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const existing = [...(await getHosts())];
      const remaining: Row[] = [];
      let added = 0;
      for (const row of preview.rows) {
        if (!row.selected) {
          remaining.push(row);
          continue;
        }
        const username = row.username.trim() || defaultUser.trim();
        const { method, keyId, password } = authenticationFor(row);
        const restriction = authenticationRestriction(row, method);
        if (!method || restriction) {
          remaining.push({
            ...row,
            error: restriction ?? "Выберите метод аутентификации.",
          });
          continue;
        }
        const error =
          conflict({ ...row, username }, existing) ??
          (row.route &&
          row.route !== DIRECT &&
          !existing.some((host) => host.id === row.route)
            ? "Выбранный промежуточный хост удалён. Выберите новый маршрут."
            : undefined);
        if (error) {
          remaining.push({
            ...row,
            error,
            selected: false,
            route: existing.some((host) => host.id === row.route)
              ? row.route
              : undefined,
          });
          continue;
        }
        try {
          existing.push(
            await addHost({
              name: row.name.trim(),
              hostname: row.hostname.trim(),
              username,
              port: row.port,
              terminalType: DEFAULT_TERMINAL_TYPE,
              authenticationMethod: method,
              password:
                method === AuthenticationMethod.Password
                  ? (password ?? "")
                  : undefined,
              jumpHostIds:
                row.route && row.route !== DIRECT ? [row.route] : undefined,
              keyId:
                method === AuthenticationMethod.PublicKey ? keyId : undefined,
            }),
          );
          added++;
        } catch (error) {
          remaining.push({ ...row, error: String(error) });
        }
      }
      const failures = remaining.filter(
        (row) => row.selected && row.error,
      ).length;
      message[failures ? "error" : "success"]({
        message: `Импортировано: ${added} · Пропущено: ${remaining.length - failures} · Ошибок: ${failures}`,
      });
      if (!remaining.length) setDefaultPassword("");
      setPreview(
        remaining.length
          ? { ...preview, rows: remaining, existing }
          : undefined,
      );
      await refresh();
    } catch (error) {
      message.error({ message: String(error) });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function hostFieldIssue(row: Row) {
    const label = row.name.trim() || row.hostname.trim() || "Выбранный хост";
    if (!row.name.trim()) return `${label}: укажите имя`;
    if (!row.hostname.trim() || /[\s%]/.test(row.hostname.trim())) {
      return `${label}: укажите допустимое имя хоста`;
    }
    if (!Number.isInteger(row.port) || row.port < 1 || row.port > 65535) {
      return `${label}: укажите порт от 1 до 65535`;
    }
    if (!row.username.trim() && !defaultUser.trim()) {
      return `${label}: укажите имя пользователя`;
    }
    if (row.proxy && !row.route) return `${label}: укажите маршрут подключения`;
  }

  const selected = preview?.rows.filter((row) => row.selected) ?? [];
  let missingMethod = 0;
  let missingKey = 0;
  let fieldIssue: string | undefined;
  let restrictedAuthentication: string | undefined;
  for (const row of selected) {
    fieldIssue ??= hostFieldIssue(row);
    if (!hasAvailableAuthentication(row)) {
      restrictedAuthentication ??= `${row.name || row.hostname}: нет поддерживаемого метода аутентификации`;
      continue;
    }
    const { method, keyId } = authenticationFor(row);
    if (!method) {
      missingMethod++;
    } else if (row.disabledAuthentication?.includes(method)) {
      restrictedAuthentication ??= authenticationRestriction(row, method);
    } else if (
      method === AuthenticationMethod.PublicKey &&
      !keys.some((key) => key.id === keyId)
    ) {
      missingKey++;
    }
  }
  const importIssues = [
    !selected.length && preview?.rows.length ? "Выберите хост для импорта" : "",
    fieldIssue,
    restrictedAuthentication,
    missingMethod
      ? `Укажите метод аутентификации для хостов: ${missingMethod}`
      : "",
    missingKey ? `Выберите сохранённый ключ для хостов: ${missingKey}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const canSave = selected.length > 0 && !importIssues;

  return (
    <>
      {dropdown ? (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            <Button
              variant="soft"
              disabled={busy}
              aria-label="Параметры локальной оболочки"
            >
              <DropdownMenu.TriggerIcon />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end">
            <DropdownMenu.Item onSelect={chooseFile}>
              Импорт конфигурации SSH…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      ) : (
        <Button variant="soft" onClick={chooseFile} disabled={busy}>
          Импорт…
        </Button>
      )}
      <Dialog.Root
        open={!!preview}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDefaultPassword("");
            setPreview(undefined);
          }
        }}
      >
        <Dialog.Content className={styles.dialog} maxWidth="1024px">
          <Dialog.Title>Импорт конфигурации SSH</Dialog.Title>
          <Dialog.Description size="2">{preview?.file}</Dialog.Description>
          <Flex direction="column" gap="3" my="3">
            {preview?.skippedMatch && (
              <Text color="amber" size="2">
                Разделы Match пропущены. Проверьте настройки перед выбором
                хостов для импорта.
              </Text>
            )}
            {preview?.skippedUnknown && (
              <Text color="amber" size="2">
                Неизвестные параметры SSH пропущены. Проверьте настройки перед
                выбором хостов для импорта.
              </Text>
            )}
            <Card className={styles.defaultsCard} size="1" variant="surface">
              <div className={styles.defaults}>
                <Flex direction="column" gap="1">
                  <Text size="2" weight="bold">
                    Значения по умолчанию
                  </Text>
                  <Text size="1" color="gray">
                    {defaultMethod === AuthenticationMethod.Password
                      ? "Пароль применяется к хостам, использующим значение по умолчанию"
                      : "Заполните недостающие значения"}
                  </Text>
                </Flex>
                <TextField.Root
                  aria-label="Имя пользователя по умолчанию"
                  value={defaultUser}
                  placeholder="Пользователь"
                  disabled={busy}
                  onChange={(event) => setDefaultUser(event.target.value)}
                />
                {authenticationSelect(
                  defaultMethod ?? "none",
                  "Аутентификация по умолчанию",
                  (value) => {
                    if (value !== AuthenticationMethod.Password) {
                      setDefaultPassword("");
                    }
                    setDefaultMethod(
                      value === "none"
                        ? undefined
                        : (value as AuthenticationMethod),
                    );
                  },
                  true,
                )}
                {defaultMethod === AuthenticationMethod.PublicKey &&
                  savedKeyField(
                    defaultKeyId,
                    "Сохранённый ключ по умолчанию",
                    setDefaultKeyId,
                    false,
                  )}
                {defaultMethod === AuthenticationMethod.Password && (
                  <TextFieldPassword
                    aria-label="Пароль по умолчанию"
                    placeholder="Необязательный пароль"
                    value={defaultPassword}
                    disabled={busy}
                    fullWidth
                    onChange={(event) => setDefaultPassword(event.target.value)}
                  />
                )}
              </div>
            </Card>
            {preview?.rows.length ? (
              <Table.Root
                className={styles.entries}
                size="1"
                layout="fixed"
                role="region"
                aria-label="Предпросмотр хостов из конфигурации SSH"
                tabIndex={0}
              >
                <Table.Header className={styles.header}>
                  <Table.Row align="center">
                    <Table.ColumnHeaderCell
                      width="2.5rem"
                      aria-label="Импорт"
                    />
                    <Table.ColumnHeaderCell width="9rem">
                      Имя
                    </Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell>Имя хоста</Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell width="4.5rem">
                      Порт
                    </Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell width="var(--username-column-width)">
                      Пользователь
                    </Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell width="var(--authentication-column-width)">
                      Метод аутентификации
                    </Table.ColumnHeaderCell>
                    <Table.ColumnHeaderCell width="var(--credential-column-width)">
                      Учётные данные
                    </Table.ColumnHeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {preview.rows.map((row, index) => {
                    return (
                      <Fragment key={row.id}>
                        <Table.Row align="center">
                          <Table.Cell justify="center">
                            <Checkbox
                              aria-label={`Импортировать ${row.name}`}
                              checked={row.selected}
                              disabled={busy}
                              onCheckedChange={(checked) =>
                                updateRow(index, {
                                  selected: checked === true,
                                })
                              }
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <TextField.Root
                              aria-label="Имя"
                              placeholder="Имя"
                              value={row.name}
                              disabled={busy}
                              onChange={(event) =>
                                updateRow(index, {
                                  name: event.target.value,
                                  error: undefined,
                                })
                              }
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <TextField.Root
                              aria-label="Имя хоста"
                              placeholder="Имя хоста"
                              value={row.hostname}
                              disabled={busy}
                              onChange={(event) =>
                                updateRow(index, {
                                  hostname: event.target.value,
                                  error: undefined,
                                })
                              }
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <TextField.Root
                              aria-label="Порт"
                              placeholder="Порт"
                              type="number"
                              value={row.port || ""}
                              disabled={busy}
                              onChange={(event) =>
                                updateRow(index, {
                                  port: Number(event.target.value),
                                  error: undefined,
                                })
                              }
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <TextField.Root
                              aria-label="Пользователь"
                              placeholder={defaultUser.trim() || "Пользователь"}
                              value={row.username}
                              disabled={busy}
                              onChange={(event) =>
                                updateRow(index, {
                                  username: event.target.value,
                                  error: undefined,
                                })
                              }
                            />
                          </Table.Cell>
                          <Table.Cell>
                            {authenticationSelect(
                              rowMethod(row) ?? "default",
                              `Аутентификация для ${row.name}`,
                              (value) =>
                                updateRow(index, {
                                  authentication:
                                    value as RowFields["authentication"],
                                  password:
                                    value === AuthenticationMethod.Password
                                      ? row.password
                                      : undefined,
                                  error: undefined,
                                }),
                              false,
                              row.disabledAuthentication,
                            )}
                          </Table.Cell>
                          <Table.Cell>{rowCredential(row, index)}</Table.Cell>
                        </Table.Row>
                        {(row.error ||
                          row.authenticationHint ||
                          !!row.disabledAuthentication?.length ||
                          !!row.agentRestrictions?.length ||
                          row.hostKeyAlias ||
                          !!row.skippedHostKeyOptions?.length ||
                          !!row.skippedConnectionOptions?.length ||
                          row.skippedRemoteCommand ||
                          row.identityFiles.length > 0 ||
                          row.proxy) && (
                          <Table.Row align="center">
                            <Table.Cell colSpan={7}>
                              <Flex direction="column" gap="1">
                                {row.error && (
                                  <Text color="red" size="2">
                                    {row.error}
                                  </Text>
                                )}
                                {row.hostKeyAlias && (
                                  <Text color="amber" size="2">
                                    HostKeyAlias ({row.hostKeyAlias}) будет
                                    пропущен. Shell360 проверяет ключ сервера по
                                    имени хоста и порту подключения. Проверьте
                                    это перед выбором хоста.
                                  </Text>
                                )}
                                {!!row.skippedHostKeyOptions?.length && (
                                  <Text color="amber" size="2">
                                    Параметры{" "}
                                    {row.skippedHostKeyOptions.join(", ")} будут
                                    пропущены. Shell360 использует собственное
                                    хранилище известных хостов и запрашивает
                                    подтверждение неизвестных ключей. Проверьте
                                    это перед выбором хоста.
                                  </Text>
                                )}
                                {row.skippedRemoteCommand && (
                                  <Text color="amber" size="2">
                                    RemoteCommand будет пропущен. Проверьте это
                                    перед импортом хоста.
                                  </Text>
                                )}
                                {!!row.skippedConnectionOptions?.length && (
                                  <Text color="amber" size="2">
                                    {row.skippedConnectionOptions.join(", ")}{" "}
                                    будут пропущены. Перед импортом проверьте
                                    адрес назначения и необходимые
                                    перенаправления портов.
                                  </Text>
                                )}
                                {!!row.agentRestrictions?.length && (
                                  <Text color="amber" size="2">
                                    Агент SSH недоступен, поскольку Shell360 не
                                    может применить{" "}
                                    {row.agentRestrictions.join(" и ")}.
                                    Выберите подходящий сохранённый ключ или
                                    другой разрешённый метод.
                                  </Text>
                                )}
                                {!!row.disabledAuthentication?.length && (
                                  <Text color="gray" size="2">
                                    {hasAvailableAuthentication(row)
                                      ? `Отключено в конфигурации SSH: ${row.disabledAuthentication
                                          .map(
                                            (method) =>
                                              authenticationLabels[method],
                                          )
                                          .join(", ")}`
                                      : "Конфигурация SSH не разрешает ни один метод аутентификации, поддерживаемый Shell360."}
                                  </Text>
                                )}
                                <Flex gap="2" align="center" wrap="wrap">
                                  {row.authenticationHint && (
                                    <Text size="1" color="gray">
                                      Предпочтительно в конфигурации SSH:{" "}
                                      {row.authenticationHint}
                                    </Text>
                                  )}
                                </Flex>
                                {row.identityFiles.length > 0 && (
                                  <Flex direction="column" gap="1">
                                    <Text color="amber" size="2">
                                      Указаны пути IdentityFile. Выберите
                                      соответствующий сохранённый ключ или
                                      другой способ входа.
                                    </Text>
                                    {row.identityFiles.map((file) => (
                                      <Text key={file} size="2">
                                        {file}
                                      </Text>
                                    ))}
                                  </Flex>
                                )}
                                {row.proxy && (
                                  <Flex gap="2" align="center" wrap="wrap">
                                    <Text color="amber" size="2">
                                      Настроенный прокси: {row.proxy}
                                    </Text>
                                    <Select.Root
                                      value={row.route ?? ""}
                                      disabled={busy}
                                      onValueChange={(route) =>
                                        updateRow(index, {
                                          route,
                                          error: undefined,
                                        })
                                      }
                                    >
                                      <Select.Trigger
                                        aria-label={`Промежуточные хосты для ${row.name}`}
                                        placeholder="Промежуточные хосты"
                                      />
                                      <Select.Content>
                                        <Select.Item value={DIRECT}>
                                          Подключаться напрямую
                                        </Select.Item>
                                        {preview.existing.map((host) => (
                                          <Select.Item
                                            key={host.id}
                                            value={host.id}
                                          >
                                            {getHostName(host)}
                                          </Select.Item>
                                        ))}
                                      </Select.Content>
                                    </Select.Root>
                                  </Flex>
                                )}
                              </Flex>
                            </Table.Cell>
                          </Table.Row>
                        )}
                      </Fragment>
                    );
                  })}
                </Table.Body>
              </Table.Root>
            ) : (
              <Text size="2">Явные псевдонимы Host не найдены.</Text>
            )}
          </Flex>
          <Flex align="center" justify="end" gap="2" wrap="wrap">
            <Text
              as="div"
              size="2"
              color="amber"
              role="status"
              className={styles.importStatus}
            >
              {importIssues}
            </Text>
            <Dialog.Close>
              <Button variant="soft" color="gray" disabled={busy}>
                Закрыть
              </Button>
            </Dialog.Close>
            <Button disabled={busy || !canSave} onClick={save}>
              {busy ? "Импорт…" : `Импорт (${selected.length})`}
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
    </>
  );
}
