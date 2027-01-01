# Six Degrees of Latency 🥓

Exploring graph databases, traversal algorithms, and performance trade-offs through the [Six Degrees of Kevin Bacon](https://en.wikipedia.org/wiki/Six_Degrees_of_Kevin_Bacon).

## Overview

Six Degrees of Latency is an experimental benchmarking project investigating how different graph traversal strategies perform against real-world movie and actor data.

The goal is not simply to find the shortest path between two actors, but to understand the computational, architectural, and operational trade-offs involved in finding it.

## Traversal Strategies

| Strategy                      | Engine            | Implementation |
|-------------------------------|-------------------|---|
| Variable-length path matching | Neptune Database  | openCypher |
| Breadth-first search          | Neptune Database  | TypeScript + openCypher |
| Bidirectional BFS             | Neptune Database  | TypeScript + openCypher |
| Native shortest-path search   | Neptune Analytics | openCypher |
|                     | Neo4j?            |                |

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

IMDb data is subject to its non-commercial licensing terms and is not distributed with this repository. These commands fetch it and load it:

```bash
npm run data:build -- --min-votes 1000        # download IMDb (about 1.4 GB, once) and build data/graph/imdb-1000
npm run data:fixture                          # or write a small hand-picked graph to data/graph/fixture
npm run deploy -- --profile <profile>         # Neptune bills by the hour from here
npm run data:load -- imdb-1000 --profile <profile>
npm run destroy -- --profile <profile>        # deletes Neptune and the API, keeps the S3 bucket
```

`--min-votes 0` keeps every movie but increases the size by a huge amount. Loading adds to whatever is already in the graph.

## Status

WIP

## License

MIT
