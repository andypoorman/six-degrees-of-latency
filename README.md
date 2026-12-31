# Six Degrees of Latency 🥓

Exploring graph databases, traversal algorithms, and performance trade-offs through the [Six Degrees of Kevin Bacon](https://en.wikipedia.org/wiki/Six_Degrees_of_Kevin_Bacon).

## Overview

Six Degrees of Latency is an experimental benchmarking project investigating how different graph traversal strategies perform against real-world movie and actor data.

The goal is not simply to find the shortest path between two actors, but to understand the computational, architectural, and operational trade-offs involved in finding it.

## Traversal Strategies

| Strategy | Engine | Implementation |
|---|---|---|
| Variable-length path matching | Neptune Database | openCypher |
| Breadth-first search | Neptune Database | TypeScript + openCypher |
| Bidirectional BFS | Neptune Database | TypeScript + openCypher |
| Native shortest-path search | Neptune Analytics | openCypher |

## Benchmarking

Each strategy will be evaluated against identical datasets and workloads, measuring:

- Query latency and percentile distributions
- Database round trips
- Traversal efficiency
- Scalability across dataset sizes
- Memory and compute utilization
- Infrastructure costs

## Technology Stack

- TypeScript / Node.js
- Amazon Neptune
- Amazon Neptune Analytics
- openCypher
- AWS CDK
- Amazon S3
- Amazon ECS / Fargate
- Docker
- maybe gremlin?

## Data

The project will use publicly downloadable [IMDb datasets](https://datasets.imdbws.com/) to construct a graph of actors, movies, and their edge relationships.

IMDb data is subject to its non-commercial licensing terms and is not distributed with this repository. The script will probably retrieve it

## Status

WIP

## License

MIT
