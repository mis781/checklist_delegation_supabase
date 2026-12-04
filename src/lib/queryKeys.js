import { queryClient } from "../main";

export const QUERY_KEYS = {
  pendingSummary: ["pendingSummary"],
  checklist: ["checklist"],
  delegation: ["delegation"],
  docs: ["docs"],
  leads: ["leads"],
  purchase: ["purchase"],
  orderDelivery: ["orderDelivery"],
  orderReturn: ["orderReturn"],
  purchaseReturn: ["purchaseReturn"],
  queries: ["queries"],
};

/**
 * Event-driven invalidation helper: call after any save/create/update/delete
 * so related queries and sidebar badges refresh immediately without polling.
 */
export function invalidateSystemQueries(keys = []) {
  const list = Array.isArray(keys) ? keys : [keys];
  list.forEach((key) => {
    queryClient.invalidateQueries({ queryKey: Array.isArray(key) ? key : [key] });
  });
  // Always keep sidebar pending summary in sync after mutations
  queryClient.invalidateQueries({ queryKey: QUERY_KEYS.pendingSummary });
}
