CREATE TABLE IF NOT EXISTS user_collection_card_lots (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pokemon_card_image_id uuid NOT NULL REFERENCES pokemon_card_images(id) ON DELETE CASCADE,
  card_type             market_rss_card_type NOT NULL,
  quantity              int NOT NULL DEFAULT 1 CHECK (quantity > 0),
  price_cents           int NOT NULL CHECK (price_cents >= 0),
  acquired_at           date NOT NULL DEFAULT current_date,
  created_at            timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE user_collection_card_lots ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'user_collection_card_lots'
      AND policyname = 'users manage own lots'
  ) THEN
    CREATE POLICY "users manage own lots"
      ON user_collection_card_lots
      FOR ALL
      TO authenticated
      USING ((SELECT auth.uid()) = user_id)
      WITH CHECK ((SELECT auth.uid()) = user_id);
  END IF;
END $$;
