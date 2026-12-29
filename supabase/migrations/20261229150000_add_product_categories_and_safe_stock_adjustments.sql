ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS products_company_category_name_idx
  ON public.products(company_id, lower(category), lower(name))
  WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.apply_stock_movement(
  p_movement_id uuid,
  p_company_id uuid,
  p_product_id uuid,
  p_warehouse_id uuid,
  p_movement_type text,
  p_quantity_delta numeric,
  p_unit_cost_paise bigint,
  p_reason text
)
RETURNS TABLE (movement_id uuid, current_quantity numeric, average_cost_paise bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_track_inventory boolean;
  v_warehouse_id uuid;
  v_current_quantity numeric(18,3);
  v_current_value numeric;
  v_average_cost bigint;
  v_existing public.stock_movements%rowtype;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF NOT private.has_company_role(p_company_id, ARRAY['OWNER','MANAGER']) THEN
    RAISE EXCEPTION 'Only an owner or manager can adjust stock';
  END IF;
  IF p_quantity_delta IS NULL OR p_quantity_delta = 0 OR p_quantity_delta::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'A finite non-zero stock quantity is required';
  END IF;
  IF p_unit_cost_paise IS NULL OR p_unit_cost_paise < 0 THEN RAISE EXCEPTION 'Unit cost cannot be negative'; END IF;
  IF length(btrim(coalesce(p_reason,''))) < 3 THEN RAISE EXCEPTION 'A stock movement reason is required'; END IF;
  IF p_movement_type NOT IN ('OPENING','ADJUSTMENT') THEN
    RAISE EXCEPTION 'Only opening stock and manual adjustments are supported here';
  END IF;

  SELECT p.track_inventory INTO v_track_inventory
  FROM public.products p
  WHERE p.company_id = p_company_id AND p.id = p_product_id AND p.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found or archived'; END IF;
  IF NOT v_track_inventory THEN RAISE EXCEPTION 'Inventory tracking is disabled for this product'; END IF;

  IF p_warehouse_id IS NULL THEN
    SELECT w.id INTO v_warehouse_id FROM public.warehouses w
    WHERE w.company_id = p_company_id ORDER BY w.is_default DESC, w.created_at ASC LIMIT 1;
  ELSE
    SELECT w.id INTO v_warehouse_id FROM public.warehouses w
    WHERE w.company_id = p_company_id AND w.id = p_warehouse_id;
  END IF;
  IF v_warehouse_id IS NULL THEN RAISE EXCEPTION 'A valid company warehouse is required'; END IF;

  SELECT sm.* INTO v_existing FROM public.stock_movements sm
  WHERE sm.company_id = p_company_id AND sm.id = p_movement_id;
  IF FOUND THEN
    IF v_existing.product_id <> p_product_id
      OR v_existing.warehouse_id IS DISTINCT FROM v_warehouse_id
      OR v_existing.quantity_delta <> p_quantity_delta
      OR v_existing.movement_type <> p_movement_type THEN
      RAISE EXCEPTION 'Movement ID already exists with different data';
    END IF;
    v_movement_id := v_existing.id;
  ELSE
    SELECT coalesce(sum(sm.quantity_delta),0), coalesce(sum(sm.quantity_delta * sm.unit_cost_paise),0)
    INTO v_current_quantity, v_current_value
    FROM public.stock_movements sm
    WHERE sm.company_id = p_company_id AND sm.product_id = p_product_id AND sm.warehouse_id = v_warehouse_id;

    IF v_current_quantity + p_quantity_delta < 0 THEN
      RAISE EXCEPTION 'Insufficient stock. Available: %, requested: %', v_current_quantity, abs(p_quantity_delta);
    END IF;
    v_average_cost := CASE WHEN v_current_quantity > 0 THEN round(v_current_value / v_current_quantity)::bigint ELSE p_unit_cost_paise END;

    INSERT INTO public.stock_movements (
      id, company_id, product_id, warehouse_id, movement_type, quantity_delta,
      unit_cost_paise, reference_type, reason, created_by
    ) VALUES (
      p_movement_id, p_company_id, p_product_id, v_warehouse_id, p_movement_type, p_quantity_delta,
      CASE WHEN p_quantity_delta < 0 THEN v_average_cost ELSE p_unit_cost_paise END,
      'MANUAL', btrim(p_reason), v_user_id
    );
    v_movement_id := p_movement_id;
  END IF;

  SELECT coalesce(sum(sm.quantity_delta),0), coalesce(sum(sm.quantity_delta * sm.unit_cost_paise),0)
  INTO v_current_quantity, v_current_value
  FROM public.stock_movements sm
  WHERE sm.company_id = p_company_id AND sm.product_id = p_product_id AND sm.warehouse_id = v_warehouse_id;

  RETURN QUERY SELECT v_movement_id, v_current_quantity,
    CASE WHEN v_current_quantity > 0 THEN round(v_current_value / v_current_quantity)::bigint ELSE 0::bigint END;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_stock_movement(uuid,uuid,uuid,uuid,text,numeric,bigint,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_stock_movement(uuid,uuid,uuid,uuid,text,numeric,bigint,text) TO authenticated;
