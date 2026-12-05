-- +goose Up
-- Search compares a normalised form of the title: lower case, with every run of punctuation or
-- spaces collapsed to one space ("Baldur's Gate 3" -> "baldur s gate 3"). The API normalises the
-- query the same way, so "baldurs-gate" and "Baldur's Gate" behave alike. A trigram GIN index on
-- this column serves both substring (LIKE) and fuzzy (word_similarity) matching.
ALTER TABLE products
    ADD COLUMN search_text text GENERATED ALWAYS AS (
        btrim(regexp_replace(lower(title), '[^a-z0-9]+', ' ', 'g'))
    ) STORED;

DROP INDEX products_title_trgm;
CREATE INDEX products_search_trgm ON products USING gin (search_text gin_trgm_ops);

-- +goose Down
DROP INDEX products_search_trgm;
ALTER TABLE products DROP COLUMN search_text;
CREATE INDEX products_title_trgm ON products USING gin (lower(title) gin_trgm_ops);
