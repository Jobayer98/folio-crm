import { BookingFrame } from "../../frame";

/** A link that never was, one of a canceled meeting and one of a meeting that has begun look the same. */
export default function BookingNotFound() {
  return (
    <BookingFrame>
      <div className="grid gap-3">
        <h1 className="m-0 text-xl font-semibold text-ink">Booking not found</h1>
        <p className="m-0 text-ink-muted">This link does not work, or no longer does: the meeting was canceled or has already started. Contact the business you booked with.</p>
      </div>
    </BookingFrame>
  );
}
