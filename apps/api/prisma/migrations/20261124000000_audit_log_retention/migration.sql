-- Keep audit rows immutable while allowing only explicitly authorized app transactions to delete.
CREATE OR REPLACE FUNCTION protect_audit_log() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('muthonews.authorized_audit_delete', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'Audit logs may only be deleted by an authorized application flow'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;

  IF (to_jsonb(NEW) - 'hidden_at' - 'hidden_by') IS DISTINCT FROM
     (to_jsonb(OLD) - 'hidden_at' - 'hidden_by') THEN
    RAISE EXCEPTION 'Audit log contents are immutable' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
