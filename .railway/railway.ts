import { defineRailway, github, project, service } from "railway/iac";

/**
 * Настройки сервиса на Railway (вместо railway.json, который Railway больше не читает).
 * При выкладке файл сам НЕ применяется. После правки:
 *   railway config plan   — показать, что изменится (ничего не меняет)
 *   railway config apply  — применить
 * Переменные и ключи здесь не хранятся и этим файлом не меняются (managed: false) — они в Railway → Variables.
 * commitSha в source не указывать: он закрепит сайт на старой версии.
 */
// файл отвечает только за свой сервис: другие ресурсы проекта он не удалит
export const partial = "zakupki-crm";

export default defineRailway(() => {
  const crm = service("zakupki-crm", {
    source: github("man24379dslll-del/zakupki-crm", { branch: "main", checkSuites: false }),
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    // новая версия получает посетителей только после ответа /api/health (до этого идут миграции)
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    // перезапуск после сбоя (ON_FAILURE) у Railway по умолчанию: если указать его явно, plan всегда показывает отличие
    deploy: { restartPolicyMaxRetries: 5 },
    replicas: { "europe-west4-drams3a": 1 },
  });

  return project("kind-compassion", {
    variables: { managed: false },
    resources: [crm],
  });
});
