# Distributed Payment Gateway

A backend-focused, microservices-based payment gateway designed to explore the engineering challenges behind reliable, secure, and scalable payment processing systems.

The project focuses on building a production-oriented payment infrastructure with strong authentication, transaction safety, concurrency handling, and reliable inter-service communication.

## Overview

The goal of this project is to design and develop a distributed payment gateway that can handle payment operations reliably, even in scenarios involving concurrent requests, service failures, retries, and unexpected crashes.

Instead of building a simple payment CRUD application, this project focuses on real-world backend engineering concepts such as:

- Microservices architecture
- Database-per-service pattern
- Secure merchant authentication
- API key management
- Idempotent payment processing
- Transaction management and concurrency control
- Event-driven communication using Kafka
- Distributed system reliability

## Tech Stack

| Technology | Purpose |
|---|---|
| Node.js | Backend runtime |
| Express.js | REST API development |
| PostgreSQL | Relational database |
| Redis | Caching and coordination |
| Apache Kafka | Asynchronous event communication |
| Docker | Containerized infrastructure |
| JWT (RS256) | Access token authentication |
| Argon2id | Password hashing |
| Node.js Test Runner | Unit and integration testing |

**Language:** JavaScript (CommonJS)

## Architecture

The project follows a microservices-based architecture with independent services and isolated databases.

Planned service boundaries:

| Service | Responsibility |
|---|---|
| API Gateway | Central entry point for incoming requests |
| Merchant Service | Merchant registration, authentication, sessions and API keys |
| Payment Service | Payment creation, processing and lifecycle management |
| Provider Service | External payment provider integrations |
| Ledger Service | Financial records and transaction tracking |
| Refund Service | Refund processing |
| Webhook Service | Event notifications to merchants |
| Reconciliation Service | Matching internal and provider transaction records |

Services communicate through a combination of synchronous APIs and asynchronous event-driven messaging.

## Implemented Features

### Merchant Service — Authentication & Authorization

The Merchant Service authentication and authorization milestone has been implemented and tested.

**1. Merchant Registration & Login**
- Merchant registration with input validation.
- Secure password hashing using Argon2id.
- Login with generic invalid-credential responses.
- Merchant status-based access restrictions.

**2. JWT Authentication**
- RS256 asymmetric JWT signing and verification.
- Short-lived access tokens.
- Secure token claims and validation.
- Authentication middleware with session verification.

**3. Session Management**
- Multiple independent merchant sessions.
- 30-day absolute session expiry.
- Secure refresh token generation and SHA-256 hashing.
- Refresh token rotation.
- Refresh token reuse detection.
- Session revocation and logout.
- Immediate rejection of revoked sessions.

**4. API Key Management**
- TEST and LIVE API key environments.
- Secure random secret generation.
- SHA-256 hashing of API key secrets.
- Full API key revealed only at creation.
- API key listing, retrieval and revocation.
- Merchant status-based API key restrictions.

**5. Authorization & Ownership Enforcement**
- Merchant authentication on protected API key endpoints.
- Resource ownership validation at service and repository levels.
- Protection against cross-merchant IDOR attacks.
- Merchant identity derived from authenticated context rather than URL parameters.

## Reliability & Security Principles

The project is being designed around the following engineering principles:

- Database transactions for consistency.
- Row-level locking for concurrency-sensitive operations.
- Idempotency to prevent duplicate financial operations.
- Secure credential and token storage.
- Explicit payment state transitions.
- Transactional Outbox Pattern for reliable event publishing.
- Retry handling and reconciliation for distributed failures.

These principles will be implemented and validated as the corresponding services are developed.

## Repository Structure

```text
payments-system-backend/
│
├── services/
│   ├── api-gateway/
│   ├── merchant-service/
│   ├── payment-service/
│   ├── provider-service/
│   ├── ledger-service/
│   └── ...
│
├── packages/
│   ├── contracts/
│   ├── logger/
│   └── observability/
│
├── docker-compose.yml
└── package.json
```

The repository uses npm workspaces to manage the monorepo.

## Testing

The Merchant Service authentication and authorization implementation has been validated through:

- Unit tests
- Integration tests
- Authentication middleware tests
- API key ownership and authorization tests
- Postman end-to-end testing
- Cross-merchant access testing

The implemented authentication and authorization milestone has passed its test suite.

## Current Development Status

| Component | Status |
|---|---|
| Monorepo & Infrastructure Foundation | Completed |
| Merchant Registration & Authentication | Completed |
| Session & Refresh Token Management | Completed |
| API Key Management | Completed |
| Merchant Authorization & Ownership Enforcement | Completed |
| Payment Service | Design Phase |
| Provider Integration | Planned |
| Ledger Service | Planned |
| Refund & Webhook Services | Planned |
| Reconciliation | Planned |

## Project Objective

The objective is to build a production-oriented distributed payment gateway while gaining practical experience with backend architecture, distributed systems, database consistency, security, and fault-tolerant payment processing.

**This is an actively developed engineering project.** Its architecture and implementation are being built incrementally, with an emphasis on understanding the design decisions behind reliable financial systems.