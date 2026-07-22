# Architecture decisions

## Why the browser does not call Bedrock directly

A browser cannot safely hold AWS credentials. The backend Lambda receives the chat request and uses its IAM execution role to call Amazon Bedrock.

## Why Converse API

The Bedrock Converse API provides a consistent message format across supported conversational models. The current MVP uses non-streaming `Converse`; streaming can be added later with `ConverseStream`.

## Why local JSON context for the MVP

The three source JSON files are small. Packaging them with Lambda is the fastest reliable path for a short hackathon. It avoids adding S3 ingestion, embeddings, vector search, and a knowledge-base synchronization workflow.

## Production migration path

- Store source documents in S3.
- Add retrieval through Bedrock Knowledge Bases or a custom index.
- Return source citations with each answer.
- Add Cognito.
- Store chat sessions in DynamoDB.
- Restrict CORS to the deployed frontend domain.
- Restrict IAM to approved model resources.
