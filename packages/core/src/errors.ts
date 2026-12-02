/**
 * Contract custom errors and the message shown for each.
 * The contracts must declare exactly these names; a test compares this map with the compiled ABI.
 * Placeholders in braces are filled by the caller.
 */
export const CONTRACT_ERROR_MESSAGES = {
  NotSeller: "Only this channel's seller can do that.",
  NotBuyer: "Only the subscriber can do that.",
  NotEscrow: "Only the subscription escrow can do that.",
  NotDeployer: "Only the deployer can do that.",
  EscrowAlreadySet: "The escrow address is already set.",
  ChannelNotFound: "That channel doesn't exist.",
  ChannelIsRetired: "This channel has been retired and no longer makes calls.",
  NotAccepting: "This channel isn't taking new subscribers right now.",
  ChannelFull: "This channel has reached its subscriber limit.",
  PriceAboveMax: "The price changed to {price} USDG. Review and try again.",
  DailyCallLimit: "You've reached this channel's daily call limit (UTC day).",
  CiphertextSize: "The sealed call is empty or too large.",
  NotCommitted: "This call has already been scored.",
  CallNotFound: "That call doesn't exist.",
  HorizonNotReached: "This call can't be scored until {opensAt}.",
  ResolveWindowClosed: "The scoring window has closed; this call will be expired instead.",
  ResolveWindowOpen: "This call can still be scored, so it can't be expired yet.",
  BadReveal: "The revealed call doesn't match its commitment.",
  AssetNotInChannel: "That asset isn't part of this channel.",
  BadProbability: "Probability must be between 1% and 99%.",
  BadRound: "Those price rounds don't prove the required times.",
  CallNotFinal: "A call in this period is still being scored. Try again later.",
  TooEarly: "Settlement opens at {time}.",
  AlreadySettled: "Already settled.",
  NotActive: "This subscription is no longer active.",
  BadEndSeq: "That end position doesn't match the period's calls.",
  NotAccumulated: "Every call in this period must be counted before settling.",
  InvalidChannelTerms: "Those channel terms are outside the allowed limits.",
  InvalidAssets: "Assets must be enabled, unique and sorted.",
  InvalidDeliveryKey: "The delivery key is missing.",
  InvalidAsset: "That asset configuration is invalid.",
  UnknownAsset: "That asset isn't registered.",
  ParamOutOfBounds: "That value is outside the allowed bounds.",
  ZeroAddress: "An address must not be empty.",
  InvalidMetadata: "The channel description reference is invalid.",
} as const;

export type ContractErrorName = keyof typeof CONTRACT_ERROR_MESSAGES;

export function contractErrorMessage(name: string, params: Record<string, string> = {}): string {
  const template = (CONTRACT_ERROR_MESSAGES as Record<string, string>)[name];
  if (template === undefined) return "The transaction was rejected by the contract.";
  return template.replace(/\{(\w+)\}/g, (_, key: string) => params[key] ?? `{${key}}`);
}
