// Integrations' public interface. Other contexts import only from here; provider types never appear (BR-INT-012).
export { IntegrationProviders } from "./registry.js";
// Consumers (Acquisition, later Conversations) register for a capability, read a delivery's notices and record their
// outcome through `Deliveries`, on the event `integrations.delivery-received` v1.
export { Deliveries, deliveryReceived, type NormalizedNotice } from "./deliveries.js";
