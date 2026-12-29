ALTER TABLE "wh_crm_products" ADD COLUMN "line" text;--> statement-breakpoint
ALTER TABLE "wh_goods" ADD COLUMN "line" text;--> statement-breakpoint

-- Каналов у товаров склада остаётся четыре: ПП, ЗДР, ФТ, Лаки (решение заказчика от 29.12.2026).
-- Для пустой базы безопасно. То же правило в программе — channelOf (src/lib/warehouse/channels.ts), совпадение проверяет тест.
-- правило
CREATE TEMP TABLE "wh_channel_map" AS SELECT "id", "name", "channel" AS "was", CASE
  WHEN "channel" ~ '^([Фф][Тт] ?- ?)?[Зз][Дд][Рр]' THEN 'ЗДР'
  WHEN "channel" ~ '^([Пп][Пп]|[Пп][Оо][Лл][Яя])([^а-яА-ЯёЁ]|$)' THEN 'ПП'
  WHEN "channel" ~ '^([Фф][Тт]([^а-яА-ЯёЁ]|$)|[Фф][Ии][Тт][Оо][Тт][Рр][Ее][Йй][Дд])' THEN 'ФТ'
  WHEN "channel" ~ '^[Лл][Аа][Кк][Ии]([^а-яА-ЯёЁ]|$)' THEN 'Лаки'
END AS "now" FROM "wh_goods" WHERE "channel" IS NOT NULL;--> statement-breakpoint
INSERT INTO "activity_logs" ("action", "entity_type", "entity_id", "summary", "changes")
SELECT 'update', 'warehouse', 'goods-channel', 'Склад: канал «' || "was" || '» → ' || coalesce('«' || "now" || '»', 'не указан') || ', товаров: ' || count(*),
  jsonb_build_object('Канал', jsonb_build_array("was", "now"), 'Товары', jsonb_build_array(NULL, string_agg("name", '; ' ORDER BY "name")))
FROM "wh_channel_map" WHERE "was" IS DISTINCT FROM "now" GROUP BY "was", "now";--> statement-breakpoint
-- пометка, которая была написана в канале, остаётся пометкой
UPDATE "wh_goods" g SET "channel" = m."now", "line" = CASE WHEN m."now" = 'Лаки' THEN 'Лаки' END, "mark" = coalesce(g."mark", CASE WHEN m."was" ~ '^(СНЯТО|Снято|снято)' THEN 'СНЯТО' WHEN m."was" ~ '^ПП (тест|ТЕСТ)' THEN 'ТЕСТ' END)
FROM "wh_channel_map" m WHERE m."id" = g."id";--> statement-breakpoint
DROP TABLE "wh_channel_map";
