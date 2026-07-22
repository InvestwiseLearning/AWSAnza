# Kiro prompts

Use these prompts in order. Ask Kiro to modify the existing repository rather than creating a separate app.

## Prompt 1: inspect and plan

Review this repository. It contains a React/Vite TypeScript frontend, an AWS Lambda Node.js backend, an AWS SAM template, and three De Anza JSON data files. Explain the architecture, identify any deployment risks, and create a short implementation checklist. Do not change code yet.

## Prompt 2: validate backend

Review `backend/index.mjs` and `template.yaml`. Verify that the Lambda can receive an API Gateway HTTP API POST request, validate chat messages, invoke Amazon Bedrock through the Converse API, and return valid CORS headers. Fix only concrete errors. Keep AWS credentials out of the browser. Use the `BEDROCK_MODEL_ID` environment variable.

## Prompt 3: improve the React interface

Improve the existing React chat interface without replacing the architecture. Keep it mobile responsive and accessible. Add a clear loading state, error handling, suggested scheduling questions, a reset button, and readable multi-paragraph responses. Do not add a large UI framework.

## Prompt 4: project-specific behavior

Improve the Lambda system prompt so the assistant helps De Anza administrators understand student-centered scheduling. It must distinguish enrollment from awards, avoid inventing major counts, explain missing data, and prioritize pathway conflicts using demand, course sequencing, modality, scarcity, graduation/transfer impact, and equity.

## Prompt 5: deployment check

Review the entire project as if it must be demo-ready today. Produce exact commands for local frontend testing, `sam build`, `sam deploy --guided`, setting `VITE_API_URL`, and building the frontend. Identify the five most likely AWS errors and how to fix each.

## Optional prompt: DynamoDB history

Add optional DynamoDB conversation persistence. Create a table in the SAM template keyed by `sessionId`, update the Lambda to read and write the latest 12 messages, and update the React app to generate and send a stable session ID. Keep the feature simple and document the extra IAM permissions.
