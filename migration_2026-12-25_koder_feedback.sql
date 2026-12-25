-- ============================================================
-- Міграція: «Не те» в Кодері - запити, на яких підбір за змістом помилився
-- Таблиця koder_feedback + RLS
-- Дата: 2026-12-25
-- Застосувати в Supabase SQL Editor (проєкт rpe-pmg). Повторний запуск безпечний.
--
-- Навіщо. Локальна модель Кодера (pmg-lite.js) вчиться на парах «запит - правильний код».
-- Рядок з'являється ЛИШЕ тоді, коли експерт сам натиснув «Не те», побачив текст і підтвердив
-- надсилання. Персональних даних тут бути не повинно: форма про це попереджає, а довгі числа
-- (РНОКПП, телефон, номер картки) не приймають ні форма, ні ця таблиця.
-- Пише - expert і вище; читає - автор своє, director і admin усе. Змінювати рядки не можна.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.koder_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  -- запит, як його підтвердив експерт
  query TEXT NOT NULL CHECK (char_length(query) BETWEEN 3 AND 400 AND query !~ '\d{8,}'),
  -- правильний код, група чи пункт (необов'язково)
  answer TEXT CHECK (answer IS NULL OR (char_length(answer) <= 200 AND answer !~ '\d{8,}')),
  -- що показала модель: коди й пункти, без тексту
  shown TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(shown) <= 40),
  model TEXT CHECK (char_length(model) <= 40)
);

COMMENT ON TABLE public.koder_feedback IS
  'Помилки підбору за змістом у Кодері: запит, правильна відповідь експерта, що показала модель. Без персональних даних.';

CREATE INDEX IF NOT EXISTS koder_feedback_created_idx ON public.koder_feedback (created_at);

ALTER TABLE public.koder_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.koder_feedback FROM anon;
GRANT SELECT, INSERT, DELETE ON public.koder_feedback TO authenticated;

DROP POLICY IF EXISTS "koder_feedback_insert" ON public.koder_feedback;
CREATE POLICY "koder_feedback_insert" ON public.koder_feedback
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid()
      AND p.role IN ('expert', 'manager', 'deputy_director', 'director', 'admin'))
  );

DROP POLICY IF EXISTS "koder_feedback_select" ON public.koder_feedback;
CREATE POLICY "koder_feedback_select" ON public.koder_feedback
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('director', 'admin'))
  );

-- прибрати рядок, якщо туди все ж потрапило зайве: автор або director / admin
DROP POLICY IF EXISTS "koder_feedback_delete" ON public.koder_feedback;
CREATE POLICY "koder_feedback_delete" ON public.koder_feedback
  FOR DELETE TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('director', 'admin'))
  );

NOTIFY pgrst, 'reload schema';
