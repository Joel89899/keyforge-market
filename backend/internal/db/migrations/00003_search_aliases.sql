-- +goose Up
-- Search aliases: extra words a product should be found by, such as common abbreviations
-- ("gta" for Grand Theft Auto V). They are folded into the normalised search text, so the
-- same matching rules apply; they are never shown to buyers.
ALTER TABLE products ADD COLUMN aliases text NOT NULL DEFAULT '' CHECK (length(aliases) <= 200);

DROP INDEX products_search_trgm;
ALTER TABLE products DROP COLUMN search_text;
ALTER TABLE products
    ADD COLUMN search_text text GENERATED ALWAYS AS (
        btrim(regexp_replace(lower(title || ' ' || aliases), '[^a-z0-9]+', ' ', 'g'))
    ) STORED;
CREATE INDEX products_search_trgm ON products USING gin (search_text gin_trgm_ops);

-- +goose Down
DROP INDEX products_search_trgm;
ALTER TABLE products DROP COLUMN search_text;
ALTER TABLE products DROP COLUMN aliases;
ALTER TABLE products
    ADD COLUMN search_text text GENERATED ALWAYS AS (
        btrim(regexp_replace(lower(title), '[^a-z0-9]+', ' ', 'g'))
    ) STORED;
CREATE INDEX products_search_trgm ON products USING gin (search_text gin_trgm_ops);
