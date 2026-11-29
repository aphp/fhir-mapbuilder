# 6. Java 17 as the validation server's baseline

Date: 2026-10-20

## Status

Accepted.

Taken while preparing the move to Spring Boot 4 and Matchbox 5.

## Context

The validation server required Java 21, which the extension checks before
starting it. `matchbox-engine`, the only part of Matchbox we embed, is compiled
for Java 17, in 4.1.x and in 5.0.0-rc1 alike; Spring Boot 4 also requires 17.
Our own code uses no Java 21 API.

## Decision

- The validation server targets Java 17 (`maven.compiler.release`), and the
  extension accepts any Java 17 or later.
- The Java tests run on JDK 17 (the baseline) and on the latest LTS, so a
  dependency that silently requires a newer JDK fails the build.

## Considered options

- **Stay on Java 21.** Rejected: it demands more of users than the engine
  does, for no API we use.

## Consequences

- Raising the baseline later breaks users who run Java 17; it needs its own
  decision, normally driven by `matchbox-engine` raising its own.
- Java 21 language features and APIs (sequenced collections, virtual threads,
  pattern-matching `switch`) are unavailable in the server's code.
