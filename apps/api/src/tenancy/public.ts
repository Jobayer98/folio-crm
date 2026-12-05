// Tenancy's public interface (Tenancy specification §H). Other contexts import only from here (D14).
export { lockCurrency } from "./currency.js";
export { can, permissions, permissionsOf, type Permission } from "./permissions.js";
export { RequirePermission, actorOf, declaredPermissions, resolveActor, type ActorContext } from "./pipeline.js";
export { visibilityScope, type VisibilityScope } from "./scope.js";
