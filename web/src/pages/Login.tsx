import { ApiFailure, postJson, setCsrfToken } from "@/api/client.ts";
import { loginOptionsQuery, sessionQuery } from "@/api/queries.ts";
import type { Session } from "@/api/types.ts";
import { Alert, AlertDescription } from "@/components/ui/alert.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent } from "@/components/ui/card.tsx";
import { Field, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Spinner } from "@/components/ui/spinner.tsx";
import { useI18n } from "@/i18n/index.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Server, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";

export function LoginPage() {
  const { t, tDynamic } = useI18n();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const options = useQuery(loginOptionsQuery).data;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const onSession = (s: Session) => {
    setCsrfToken(s.csrf_token);
    qc.setQueryData(sessionQuery.queryKey, s);
    void navigate({ to: "/overview" });
  };

  const login = useMutation({
    mutationFn: () => postJson<Session>("/session", { username, password }),
    onSuccess: onSession,
    onError: () => setPassword(""),
  });
  const tailscale = useMutation({
    mutationFn: () => postJson<Session>("/session/tailscale"),
    onSuccess: onSession,
  });

  const error = login.error ?? tailscale.error;
  const errorText =
    error instanceof ApiFailure && error.body
      ? tDynamic(error.body.message_key, error.body.params)
      : error
        ? t("error.network")
        : null;
  const busy = login.isPending || tailscale.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };

  return (
    <main className="flex min-h-svh items-center justify-center bg-subtle p-4">
      <Card className="w-full max-w-sm">
        <CardContent className="flex flex-col gap-5">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Server className="size-5" aria-hidden="true" />
            </div>
            <div className="flex min-w-0 flex-col leading-tight">
              <h1 className="text-lg font-semibold">{t("login.title")}</h1>
              <span className="truncate text-xs text-muted-foreground">
                {options ? `${options.host} · ${options.address}` : "Lanfold"}
              </span>
            </div>
          </div>

          {errorText ? (
            <Alert variant="destructive" role="alert">
              <AlertTriangle />
              <AlertDescription>{errorText}</AlertDescription>
            </Alert>
          ) : null}

          {options?.tailscale ? (
            <>
              <Button variant="outline" size="lg" disabled={busy} onClick={() => tailscale.mutate()}>
                {tailscale.isPending ? <Spinner data-icon="inline-start" /> : <ShieldCheck data-icon="inline-start" />}
                {t("login.tailscale", { login: options.tailscale.login })}
              </Button>
              <FieldSeparator>{t("login.or")}</FieldSeparator>
            </>
          ) : null}

          <form onSubmit={submit} noValidate>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="username">{t("login.username")}</FieldLabel>
                <Input
                  id="username"
                  name="username"
                  autoComplete="username"
                  autoFocus
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="password">{t("login.password")}</FieldLabel>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <Button type="submit" size="lg" disabled={busy || !username || !password}>
                {login.isPending ? <Spinner data-icon="inline-start" /> : null}
                {t("login.submit")}
              </Button>
            </FieldGroup>
          </form>

          <p className="text-xs text-muted-foreground">{t("login.note")}</p>
        </CardContent>
      </Card>
    </main>
  );
}
