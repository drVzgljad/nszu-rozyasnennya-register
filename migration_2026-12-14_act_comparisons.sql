-- ============================================================
-- Міграція: порівняння редакцій проєктів актів (вікно на схемі погодження ПМГ-2027)
-- Таблиця pmg_act_comparisons + RLS
-- Дата: 2026-12-14
-- Застосувати в Supabase SQL Editor (проєкт rpe-pmg).
--
-- УВАГА. У цьому файлі ЗМІСТУ ПОРІВНЯНЬ НЕМАЄ: міграція створює порожню таблицю
-- і політики доступу. Дані заливає SQL, який збирає локальний скрипт
-- 29_ПМГ-2027_подання_МОЗ/_порівняння_Порядку_наш_vs_МОЗ_09.12/seed_supabase.py
-- (поза репозиторієм деплою).
--
-- Чому не json-файл розділу: редакція МОЗ — непублічний проєкт акта, а файл у
-- публічному репозиторії віддається будь-кому в обхід оверлея входу. RLS тут
-- і є замком; на сайті лежить лише код вікна (pakety/approval.js).
-- ============================================================

-- Рядок = одне порівняння (довідка) цілком: сторінка показує його одним вікном.
--   key      ім'я порівняння, напр. poriadok_2027_nszu_vs_moz (на нього посилається
--            крок act.steps[].compare у pakety/data/approval_2027.json)
--   payload  {title, heading[], version, date, intro, sections[{title, paras[], head[], rows[][], items[]}], footer}
CREATE TABLE IF NOT EXISTS public.pmg_act_comparisons (
  key             TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  payload         JSONB NOT NULL,
  src_rev         TEXT,                     -- версія довідки, з якої залито (v1, v2…)
  updated_by_name TEXT NOT NULL DEFAULT 'Claude',
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.pmg_act_comparisons IS
  'Порівняння редакцій проєктів актів (наша редакція і редакція МОЗ). Непублічні проєкти — лише співробітникам після входу.';

ALTER TABLE public.pmg_act_comparisons ENABLE ROW LEVEL SECURITY;

-- Читання — ролі expert і вище (гість = не співробітник), як hasAccess('expert').
DROP POLICY IF EXISTS "pmg_act_comparisons_select" ON public.pmg_act_comparisons;
CREATE POLICY "pmg_act_comparisons_select" ON public.pmg_act_comparisons
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p
                 WHERE p.id = auth.uid()
                   AND p.role IN ('expert', 'manager', 'deputy_director', 'director', 'admin')));

-- Запис — лише керівництву й адміністратору. Зазвичай заливають SQL Editor-ом
-- (він працює в обхід RLS), з інтерфейсу порталу зміст не правиться.
DROP POLICY IF EXISTS "pmg_act_comparisons_write" ON public.pmg_act_comparisons;
CREATE POLICY "pmg_act_comparisons_write" ON public.pmg_act_comparisons
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p
                 WHERE p.id = auth.uid()
                   AND (p.role IN ('admin', 'director', 'deputy_director', 'manager')
                        OR p.is_head IS TRUE)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p
                      WHERE p.id = auth.uid()
                        AND (p.role IN ('admin', 'director', 'deputy_director', 'manager')
                             OR p.is_head IS TRUE)));

GRANT SELECT ON public.pmg_act_comparisons TO authenticated;
