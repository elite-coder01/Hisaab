-- Replace the exposed SECURITY DEFINER RPC with an invoker trigger.
-- The trigger validates authorization and stock balance inside the INSERT transaction.
CREATE OR REPLACE FUNCTION private.guard_stock_movement()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_track_inventory boolean;
  v_warehouse_id uuid;
  v_current_quantity numeric(18,3);
  v_current_value numeric;
  v_average_cost bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Stock movements are immutable; create a compensating adjustment instead';
  END IF;
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(NEW.company_id, ARRAY['OWNER','MANAGER']) THEN
    RAISE EXCEPTION 'Only an owner or manager can adjust stock';
  END IF;
  IF NEW.quantity_delta IS NULL OR NEW.quantity_delta = 0
    OR NEW.quantity_delta::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'A finite non-zero stock quantity is required';
  END IF;
  IF NEW.unit_cost_paise IS NULL OR NEW.unit_cost_paise < 0 THEN
    RAISE EXCEPTION 'Unit cost cannot be negative';
  END IF;
  IF length(btrim(coalesce(NEW.reason,''))) < 3 THEN
    RAISE EXCEPTION 'A stock movement reason is required';
  END IF;
  IF NEW.movement_type NOT IN ('OPENING','PURCHASE','SALE','ADJUSTMENT','RETURN','REVERSAL') THEN
    RAISE EXCEPTION 'Unsupported stock movement type';
  END IF;
  IF NEW.movement_type = 'OPENING' AND NEW.quantity_delta < 0 THEN
    RAISE EXCEPTION 'Opening stock quantity must be positive';
  END IF;

  SELECT p.track_inventory INTO v_track_inventory
  FROM public.products p
  WHERE p.company_id = NEW.company_id AND p.id = NEW.product_id AND p.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found or archived'; END IF;
  IF NOT v_track_inventory THEN RAISE EXCEPTION 'Inventory tracking is disabled for this product'; END IF;

  IF NEW.warehouse_id IS NULL THEN
    SELECT w.id INTO v_warehouse_id FROM public.warehouses w
    WHERE w.company_id = NEW.company_id ORDER BY w.is_default DESC, w.created_at ASC LIMIT 1;
  ELSE
    SELECT w.id INTO v_warehouse_id FROM public.warehouses w
    WHERE w.company_id = NEW.company_id AND w.id = NEW.warehouse_id;
  END IF;
  IF v_warehouse_id IS NULL THEN RAISE EXCEPTION 'A valid company warehouse is required'; END IF;

  SELECT coalesce(sum(sm.quantity_delta),0), coalesce(sum(sm.quantity_delta * sm.unit_cost_paise),0)
  INTO v_current_quantity, v_current_value
  FROM public.stock_movements sm
  WHERE sm.company_id = NEW.company_id AND sm.product_id = NEW.product_id AND sm.warehouse_id = v_warehouse_id;

  IF v_current_quantity + NEW.quantity_delta < 0 THEN
    RAISE EXCEPTION 'Insufficient stock. Available: %, requested: %', v_current_quantity, abs(NEW.quantity_delta);
  END IF;
  v_average_cost := CASE
    WHEN v_current_quantity > 0 THEN round(v_current_value / v_current_quantity)::bigint
    ELSE NEW.unit_cost_paise
  END;
  IF NEW.quantity_delta < 0 THEN NEW.unit_cost_paise := v_average_cost; END IF;

  NEW.warehouse_id := v_warehouse_id;
  NEW.created_by := v_user_id;
  IF coalesce(NEW.reference_type,'') = '' THEN NEW.reference_type := 'MANUAL'; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stock_movements_guard ON public.stock_movements;
CREATE TRIGGER stock_movements_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.stock_movements
FOR EACH ROW EXECUTE FUNCTION private.guard_stock_movement();

REVOKE ALL ON FUNCTION private.guard_stock_movement() FROM PUBLIC, anon, authenticated;
DROP FUNCTION IF EXISTS public.apply_stock_movement(uuid,uuid,uuid,uuid,text,numeric,bigint,text);

REVOKE INSERT, UPDATE, DELETE ON public.stock_movements FROM authenticated;
GRANT SELECT, INSERT ON public.stock_movements TO authenticated;
