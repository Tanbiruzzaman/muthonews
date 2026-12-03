# Event processing

`eventBus.publish` writes an event to Postgres as `pending`. The API worker polls due events and claims them in a transaction with `FOR UPDATE SKIP LOCKED`, so multiple API instances can safely share the queue. Claims move through `pending`, `processing`, `completed`, and `failed`; expired processing leases can be reclaimed after 15 minutes.

Each consumer has one `event_consumer_receipts` row per event, protected by a unique `(event_id, consumer_name)` constraint. Consumers receive an idempotency key in the form `<event-id>:<consumer-name>`. Database consumers run their side effects and mark their receipt completed in the same Prisma transaction. A retry skips completed receipts and only retries the incomplete consumer.

Failures retry up to five total attempts with delays of 1 minute, 5 minutes, 30 minutes, and 2 hours. The fifth failed attempt becomes terminal. The event and consumer receipt retain attempt counts, the latest error, and the next attempt time. Events with a terminal consumer failure become `failed`.

The registered consumers are `audit-log` and `notification`. Email, webhook, and analytics integrations can register additional named consumers. External side effects cannot share a Postgres transaction; those consumers must pass the supplied idempotency key to the provider, or use a transactional delivery outbox whose provider request uses that key. This is required to prevent duplicate sends if a worker crashes after a provider accepts a request but before the receipt commits.

The worker starts with the API server and checks for events every second, processing up to 25 per pass. It has no administrative replay endpoint yet; an operator can inspect `domain_events` and `event_consumer_receipts` to diagnose a terminal failure.
