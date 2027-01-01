import { BookingFrame } from "../../frame";

export default function BookingPageNotFound() {
  return (
    <BookingFrame>
      <div className="grid gap-3">
        <h1 className="m-0 text-xl font-semibold text-ink">Booking page not found</h1>
        <p className="m-0 text-ink-muted">Check the link, or ask the business that gave it to you for the current one.</p>
      </div>
    </BookingFrame>
  );
}
