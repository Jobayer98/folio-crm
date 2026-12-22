// Notifications' public interface. Other contexts import only from here.
// A context above Notifications tells members something through `NotificationFanout.notify`; those below emit events.
export { NotificationFanout, type Delivery, type NotificationCause } from "./fanout.js";
