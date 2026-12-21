-- ============================================================
-- Наради: видалення зі списку «Справ» · 21.12.2026
--   Кнопка «🗑 Видалити» в блоці «Наради із записом» (spravy/narady.js) прибирає нараду:
--   спершу її звукові доріжки з кошика meetings (політика meetings_files_delete вже є),
--   потім сам рядок. Видаляти можна ті самі люди, що й змінювати нараду:
--   той, хто записував, і ті, хто може змінювати справи відділу (dept_case_can_write).
--   Файли, які narady_sync.py уже забрав у вхідні (OneDrive), лишаються — їх прибирають руками.
-- ============================================================

DROP POLICY IF EXISTS "dept_meetings_delete" ON public.dept_meetings;
CREATE POLICY "dept_meetings_delete" ON public.dept_meetings
  FOR DELETE TO authenticated
  USING (started_by = auth.uid() OR public.dept_case_can_write(department));

-- Перевірка:
--   select policyname from pg_policies where tablename = 'dept_meetings' and cmd = 'DELETE';   -- 1 рядок
