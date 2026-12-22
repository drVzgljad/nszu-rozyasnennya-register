-- ============================================================
-- «Справи відділу»: кілька виконавців на один лист (вимога користувача 22.12.2026).
--
-- Головний виконавець — як і раніше, executor_id / executor_name (на ньому маршрут, журнал АСКОД, планувальник).
-- Решта — два паралельні масиви: co_executor_ids[i] — профіль, co_executor_names[i] — ПІБ.
-- Права не змінюються: картку й так редагує весь відділ (RLS dept_cases).
--
-- Що робить:
--   • історія справи: «Ще виконавець: ПІБ» / «Знято виконавця: ПІБ» (за першим auth-v2.js шле сповіщення);
--   • 🧩 об'єднані справи: ще виконавці приєднаної — як у головної (так само, як головний виконавець).
--
-- Застосовує власник через SQL Editor. Повторний запуск безпечний. Наявні справи не змінюються.
-- ============================================================

ALTER TABLE public.dept_cases
  ADD COLUMN IF NOT EXISTS co_executor_ids UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS co_executor_names TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS dept_cases_co_executors ON public.dept_cases USING gin (co_executor_ids);

-- Приєднали справу → ще виконавці як у головної. Ім'я на «z»: після trg_dept_cases_a_merge,
-- який зводить merged_into до головної справи групи.
CREATE OR REPLACE FUNCTION public.dept_cases_co_merge()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.merged_into IS NOT NULL AND NEW.merged_into IS DISTINCT FROM OLD.merged_into THEN
    SELECT co_executor_ids, co_executor_names INTO NEW.co_executor_ids, NEW.co_executor_names
      FROM public.dept_cases WHERE id = NEW.merged_into;
    NEW.co_executor_ids := COALESCE(NEW.co_executor_ids, '{}');
    NEW.co_executor_names := COALESCE(NEW.co_executor_names, '{}');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dept_cases_zz_co ON public.dept_cases;
CREATE TRIGGER trg_dept_cases_zz_co
  BEFORE UPDATE OF merged_into ON public.dept_cases
  FOR EACH ROW EXECUTE FUNCTION public.dept_cases_co_merge();

-- Історія й група
CREATE OR REPLACE FUNCTION public.dept_cases_co_after()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.co_executor_ids IS NOT DISTINCT FROM OLD.co_executor_ids
     AND NEW.co_executor_names IS NOT DISTINCT FROM OLD.co_executor_names THEN
    RETURN NULL;
  END IF;

  -- у приєднаної справи виконавці йдуть за головною — подію пише головна
  IF NEW.merged_into IS NULL THEN
    INSERT INTO public.dept_case_events(case_id, author_id, author_name, kind, body)
    SELECT NEW.id, auth.uid(), NEW.updated_by_name, 'executor', 'Ще виконавець: ' || n
      FROM unnest(NEW.co_executor_names) AS n
     WHERE n <> ALL (OLD.co_executor_names);
    INSERT INTO public.dept_case_events(case_id, author_id, author_name, kind, body)
    SELECT NEW.id, auth.uid(), NEW.updated_by_name, 'executor', 'Знято виконавця: ' || n
      FROM unnest(OLD.co_executor_names) AS n
     WHERE n <> ALL (NEW.co_executor_names)
       AND n IS DISTINCT FROM NEW.executor_name;   -- став головним — про це вже є «Виконавець: …»

    UPDATE public.dept_cases c
       SET co_executor_ids = NEW.co_executor_ids,
           co_executor_names = NEW.co_executor_names,
           updated_by_name = NEW.updated_by_name
     WHERE c.merged_into = NEW.id
       AND (c.co_executor_ids IS DISTINCT FROM NEW.co_executor_ids
            OR c.co_executor_names IS DISTINCT FROM NEW.co_executor_names);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_dept_cases_co_after ON public.dept_cases;
CREATE TRIGGER trg_dept_cases_co_after
  AFTER UPDATE ON public.dept_cases
  FOR EACH ROW EXECUTE FUNCTION public.dept_cases_co_after();

-- Щоб сайт одразу побачив нові поля
NOTIFY pgrst, 'reload schema';
