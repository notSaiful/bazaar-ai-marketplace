export type Currency = "INR";
export type MoneyPaise = number;

export interface AppError {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export type ProviderResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AppError };

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface IntegrationHealth {
  provider: string;
  mode: "disabled" | "mock" | "sandbox" | "live";
  configured: boolean;
  reachable: boolean | null;
  capabilities: string[];
  detail: string;
  checkedAt: string;
}

export interface ProviderContext {
  signal?: AbortSignal;
  idempotencyKey?: string;
}

export interface StoredObject {
  key: string;
  contentType: string;
  sizeBytes: number;
  storage: "database" | "supabase" | "memory";
}

export interface ObjectContents {
  bytes: Uint8Array;
  contentType: string;
  sizeBytes: number;
}

export interface ObjectStore {
  health(): Promise<IntegrationHealth>;
  put(input: {
    key: string;
    bytes: Uint8Array;
    contentType: string;
    ownerId: string;
  }, context?: ProviderContext): Promise<ProviderResult<StoredObject>>;
  get(key: string, context?: ProviderContext): Promise<ProviderResult<ObjectContents | null>>;
  remove(key: string, context?: ProviderContext): Promise<ProviderResult<null>>;
  signedUrl?(key: string, expiresInSeconds: number, context?: ProviderContext): Promise<ProviderResult<string>>;
}

export interface PaymentOrderInput {
  receipt: string;
  amountPaise: MoneyPaise;
  currency: Currency;
  notes?: Record<string, string>;
}

export interface PaymentOrder {
  provider: string;
  providerOrderId: string;
  amountPaise: MoneyPaise;
  currency: Currency;
  status: string;
}

export interface RefundInput {
  providerPaymentId: string;
  amountPaise: MoneyPaise;
  receipt: string;
  reason?: string;
}

export interface ProviderRefund {
  provider: string;
  providerRefundId: string;
  providerPaymentId: string;
  amountPaise: MoneyPaise;
  status: "pending" | "processed" | "failed";
}

export interface PaymentProvider {
  id: string;
  capabilities: {
    checkout: boolean;
    refunds: boolean;
    marketplaceAllocations: boolean;
  };
  health(): Promise<IntegrationHealth>;
  createOrder(input: PaymentOrderInput, context?: ProviderContext): Promise<ProviderResult<PaymentOrder>>;
  createRefund(input: RefundInput, context: ProviderContext & { idempotencyKey: string }): Promise<ProviderResult<ProviderRefund>>;
}

export interface CourierOption {
  provider: string;
  courierId: string;
  name: string;
  pricePaise: MoneyPaise;
  estimatedDays: number | null;
}

export interface ShipmentInput {
  orderId: string;
  courierId?: string;
  trackingNumber?: string;
}

export interface ShipmentResult {
  provider: string;
  providerShipmentId: string;
  trackingNumber: string | null;
  labelUrl: string | null;
  status: string;
}

export interface TrackingEvent {
  providerEventId: string;
  status: string;
  description: string;
  occurredAt: string;
  location?: string;
}

export interface ShippingProvider {
  id: string;
  health(): Promise<IntegrationHealth>;
  courierOptions(orderId: string, context?: ProviderContext): Promise<ProviderResult<CourierOption[]>>;
  createShipment(input: ShipmentInput, context: ProviderContext & { idempotencyKey: string }): Promise<ProviderResult<ShipmentResult>>;
  track(providerShipmentId: string, context?: ProviderContext): Promise<ProviderResult<TrackingEvent[]>>;
}

export interface NotificationMessage {
  recipient: string;
  subject?: string;
  text: string;
  idempotencyKey: string;
  metadata?: Record<string, string>;
}

export interface NotificationResult {
  provider: string;
  providerMessageId: string | null;
  status: "queued" | "sent" | "simulated";
}

export interface NotificationProvider {
  id: string;
  channel: "email" | "sms" | "whatsapp";
  health(): Promise<IntegrationHealth>;
  send(message: NotificationMessage, context?: ProviderContext): Promise<ProviderResult<NotificationResult>>;
}

export type AgentStreamEvent =
  | { type: "run_started"; runId: string }
  | { type: "text_delta"; text: string }
  | { type: "tool_started"; callId: string; tool: string }
  | { type: "tool_finished"; callId: string; tool: string; ok: boolean; evidence: string[] }
  | { type: "proposal"; proposalId: string; kind: string }
  | { type: "completed"; runId: string; status: "ok" | "error" }
  | { type: "error"; error: AppError };
