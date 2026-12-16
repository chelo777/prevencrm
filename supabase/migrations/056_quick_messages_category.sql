-- 056_quick_messages_category.sql — categoría (grupo) en mensajes rápidos.
--
-- Con 15-20 plantillas por asesor la lista plana obliga a leer todo para
-- encontrar una. `category` es texto libre y opcional: la app agrupa por ese
-- valor (respetando `position`) en la hoja de envío y en el constructor.
-- NULL = "Sin categoría"; quien no use categorías ve la lista igual que antes.
--
-- Sin tabla aparte: las categorías son personales como los mensajes (046) y
-- no tienen atributos propios. La RLS existente (por user_id) ya cubre la
-- columna nueva. Idempotente — segura de correr múltiples veces.

ALTER TABLE quick_messages
  ADD COLUMN IF NOT EXISTS category TEXT;

ALTER TABLE quick_messages
  DROP CONSTRAINT IF EXISTS quick_messages_category_len;

ALTER TABLE quick_messages
  ADD CONSTRAINT quick_messages_category_len
  CHECK (category IS NULL OR char_length(category) BETWEEN 1 AND 40);
