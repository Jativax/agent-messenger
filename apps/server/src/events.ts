import { EventEmitter } from "node:events";

export type OwnerEvent =
  | { type: "message"; chatId: string }
  | { type: "agent"; agentId: string }
  | { type: "chats" };

const bus = new EventEmitter();
bus.setMaxListeners(0);

export function publish(ownerId: string, event: OwnerEvent): void {
  bus.emit(ownerId, event);
}

export function subscribe(ownerId: string, listener: (event: OwnerEvent) => void): () => void {
  bus.on(ownerId, listener);
  return () => bus.off(ownerId, listener);
}
