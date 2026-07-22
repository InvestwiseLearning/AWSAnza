# De Anza Bedrock Chatbot

A hackathon-ready React chatbot for the De Anza Student-Centered Scheduling project.

## Architecture

React/Vite frontend -> API Gateway HTTP API -> AWS Lambda (Node.js 22) -> Amazon Bedrock Converse API

The three De Anza JSON files are packaged with the Lambda and inserted into the system context. This is appropriate for a small prototype. For a larger production dataset, move the source documents to S3 and use an Amazon Bedrock Knowledge Base or another retrieval layer.

## Important security rule

Do not call Amazon Bedrock directly from React and do not place AWS access keys in the browser. The React app calls the Lambda API; Lambda uses its IAM role to call Bedrock.

## Prerequisites

- Node.js 22
- AWS CLI configured
- AWS SAM CLI
- An AWS account with Bedrock enabled in the deployment Region
- Permission to invoke the selected model

## 1. Verify Bedrock access

In the Amazon Bedrock console, open the model catalog/playground in the Region you plan to use and test a model. The default in this project is:

`amazon.nova-lite-v1:0`

You can deploy with a different model ID if it supports the Converse API.

## 2. Deploy the backend

From the repository root:

```bash
sam build
sam deploy --guided
```

Recommended guided-deploy answers:

- Stack name: `deanza-bedrock-chatbot`
- AWS Region: use the Region where your model is available
- BedrockModelId: `amazon.nova-lite-v1:0`
- AllowedOrigin: use `*` for the hackathon; replace with your frontend URL later
- Allow SAM CLI IAM role creation: `Y`
- Save arguments to configuration file: `Y`

At the end, copy the `ChatApiUrl` output.

## 3. Run the React app

```bash
cd frontend
npm install
cp .env.example .env
```

Edit `.env` and set:

```bash
VITE_API_URL=https://YOUR_API_ID.execute-api.YOUR_REGION.amazonaws.com/chat
```

Then run:

```bash
npm run dev
```

Open the local URL shown by Vite.

## 4. Build the frontend

```bash
npm run build
```

The deployable static files will be in `frontend/dist`.

## Quick test without the React app

```bash
curl -X POST "$CHAT_API_URL" \
  -H "content-type: application/json" \
  -d '{"messages":[{"role":"user","content":"What groups should the scheduling system prioritize?"}]}'
```

## Data files

The Lambda uses:

- `backend/data/deanza_spring_2025_census_enrollment.json`
- `backend/data/deanza_degrees_certificates_by_major_2023_24.json`
- `backend/data/deanza_board_study_session_june_2026_project_context.json`

## MVP limitations

- The current context is loaded into every model request.
- Chat history is held in the browser only.
- No authentication is included.
- No persistent database is included.
- Awards by major are not current declared-major enrollment.

## Next improvements

1. Add Cognito authentication.
2. Store conversations in DynamoDB.
3. Add streaming with `ConverseStream`.
4. Move documents to S3 and add retrieval.
5. Add citations to exact source records.
6. Restrict CORS and the Bedrock IAM resource before production.
