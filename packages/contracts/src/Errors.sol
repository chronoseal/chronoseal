// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

// Canonical custom errors. Names must match packages/core/src/errors.ts (checked in CI).

// access
error NotSeller();
error NotBuyer();
error NotEscrow();
error NotDeployer();
error EscrowAlreadySet();
error ZeroAddress();

// configuration
error InvalidAsset();
error UnknownAsset();
error ParamOutOfBounds();

// channels
error ChannelNotFound();
error ChannelIsRetired();
error NotAccepting();
error ChannelFull();
error InvalidChannelTerms();
error InvalidAssets();
error InvalidMetadata();
error DailyCallLimit();
error CiphertextSize();

// calls
error CallNotFound();
error NotCommitted();
error HorizonNotReached();
error ResolveWindowClosed();
error ResolveWindowOpen();
error BadReveal();
error AssetNotInChannel();
error BadProbability();
error BadRound();

// subscriptions
error PriceAboveMax(uint128 price);
error InvalidDeliveryKey();
error NotActive();
error TooEarly();
error BadEndSeq();
error CallNotFinal(uint64 seq);
error NotAccumulated();
error AlreadySettled();
