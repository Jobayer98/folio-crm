import { FormFrame } from "./frame";

/** Every address without a working form, whether it never had one, was paused or was changed: they look the same. */
export default function FormNotFound() {
  return (
    <FormFrame>
      <div className="grid gap-3">
        <h1 className="m-0 text-xl font-semibold text-ink">Form not found</h1>
        <p className="m-0 text-ink-muted">This form is not available. Check the link, or contact the business that gave it to you.</p>
      </div>
    </FormFrame>
  );
}
