@Library('shared-library') _

properties([
    parameters([
        choice(
            name: 'ACTION',
            choices: ['Build & Deploy', 'Deploy Last Build'],
            description: 'Build a new image or redeploy the latest pushed image'
        )
    ])
])

pipeline {

    agent any

    environment {
        // Git configuration. The GitHub repo is Devops-Agent-Frontend; the checkout folder is this UI.
        REPO_URL         = 'https://github.com/Sproutsai-dev/Devops-Agent-Frontend.git'
        BRANCH           = 'main'
        CREDENTIALS_ID   = 'GitPullCredential'

        // Azure ACR. Image names follow the local compose image, sprouts-ops-ui.
        IMAGE_NAME       = 'devops-agent-frontend'
        COMPOSE_IMAGE    = 'sprouts-ops-ui'
        DOCKERFILE       = 'Dockerfile'
        ACR_LOGIN_SERVER = 'sproutsai1.azurecr.io'

        // Container on the staging server. Env comes only from this pipeline.
        CONTAINER_NAME   = 'devops-ui'
        COMPOSE_SERVICE  = 'devops-ui'
        COMPOSE_CONTAINER = 'sprouts-ops-devops-ui-1'
        DEPLOY_DIR       = '/opt/devops-agent'
        DOCKER_NETWORK   = 'devops-agent'
        HEALTH_URL       = 'http://127.0.0.1:3847/'
        CONTAINER_PORT   = '3847'
        UI_MEMORY        = '3g'

        // Same staging host and key path as the existing sprouts backend pipeline.
        SSH_KEY          = '/home/azureuser/test-app-server.pem'
        SSH_HOST         = '20.244.12.136'
        SSH_USER         = 'azureuser'

        IMAGE_TAG        = 'latest'
        DEPLOY_ENV       = 'staging'

        // App settings. Empty APP_PUBLIC_URL is filled on the server from its Tailscale address.
        OPS_ENV          = 'staging'
        APP_PUBLIC_URL   = ''
        OPS_AGENT_API_URL = 'http://devops-api:8847'
        LLM_MODE         = 'hosted'
        LLM_HOSTED_BASE_URL = 'https://qwen.aiflow.net.in/v1'
        LLM_HOSTED_MODEL = '/models/model'
        LLM_HOSTED_CHAT_URL = 'https://qwen2.aiflow.net.in/v1/chat/completions'
        LLM_BEDROCK_MODEL = 'global.anthropic.claude-opus-4-6-v1'
        LLM_BEDROCK_REGION = 'ap-southeast-2'
        LLM_ALLOW_FALLBACK = ''
        AZURE_TENANT_ID  = '9754dbc1-0544-466a-b2a9-1c2b49a55a67'
        AZURE_KEY_VAULT_URL = 'https://sprouts-test-1.vault.azure.net/'
        AZURE_SUBSCRIPTION_ID = '72bc6024-831a-4099-be81-b2078f00dd12'
        AZURE_ACR_NAME   = 'sproutsai1'
        AZURE_KEYFILE_PATH = '/secrets/keyfile.json'
        MONGO_DB         = 'ops_agent'
        JENKINS_URL      = 'https://jenkins.aiflow.net.in'
        JENKINS_USER     = 'niraj'
        PROMETHEUS_URL   = 'https://prometheus.aiflow.net.in'
        GRAFANA_METRICS_URL = 'https://grafana-metrics.aiflow.net.in'
        GRAFANA_METRICS_USER = 'sandeep'
        GRAFANA_LOGS_URL = 'http://98.70.43.175:3200'
        GRAFANA_LOGS_USER = 'admin'
        VM_PEM_DIR       = '/creds'
        VM_SSH_USER      = 'azureuser'
        VM_TEST_USER     = 'azureuser'
        VM_TEST_PORT     = '22'
        VM_HOST_SPROUTS_TEST_APP = 'host.docker.internal'
        TEAM_ALERT_EMAIL = 'dev@sproutsai.dev'
        RELEASE_MONITOR_SECONDS = '120'
        FIX_AGENT_URL    = ''
        FIX_AGENT_TOKEN  = ''
        DECIDE_MODE      = 'on'
        FOLLOWUP_MODE    = 'auto'
        CONSOLE_BIND     = '127.0.0.1'
    }

    stages {

        // ==================================================
        // 1. CHECKOUT CODE
        // ==================================================

        stage('Checkout Code') {

            when {
                expression {
                    params.ACTION == 'Build & Deploy'
                }
            }

            steps {
                script {

                    echo "Repository: ${env.REPO_URL}"
                    echo "Branch: ${env.BRANCH}"

                    pullGitRepo(
                        env.REPO_URL,
                        env.BRANCH,
                        env.CREDENTIALS_ID
                    )

                    env.GIT_SHA = sh(
                        script: 'git rev-parse --short HEAD',
                        returnStdout: true
                    ).trim()

                    echo "Checked out commit: ${env.GIT_SHA}"
                }
            }
        }

        // ==================================================
        // 2. DOCKER LOGIN TO ACR
        // ==================================================
        // NOTE: In every sh block below, the shebang (#!/bin/bash) MUST be
        // the very first characters right after the opening ''' - Jenkins only
        // honours a shebang on the first line. Otherwise the script runs under
        // /bin/sh (dash), which has no "pipefail" and fails with:
        //   "set: Illegal option -o pipefail"

        stage('Docker Login to Azure ACR') {

            when {
                expression {
                    params.ACTION == 'Build & Deploy'
                }
            }

            steps {

                withCredentials([
                    string(
                        credentialsId: 'AZURE_CLIENT_ID',
                        variable: 'AZURE_CLIENT_ID'
                    ),
                    string(
                        credentialsId: 'AZURE_CLIENT_SECRET',
                        variable: 'AZURE_CLIENT_SECRET'
                    )
                ]) {

                    sh '''#!/bin/bash
set -euo pipefail
set +x

echo "$AZURE_CLIENT_SECRET" | docker login \
    "$ACR_LOGIN_SERVER" \
    --username "$AZURE_CLIENT_ID" \
    --password-stdin

echo "ACR login successful."
'''
                }
            }
        }

        // ==================================================
        // 3. BUILD AND PUSH IMAGE
        // The Dockerfile runs npm ci and next build, so a broken console fails here.
        // ==================================================

        stage('Build & Push Image') {

            when {
                expression {
                    params.ACTION == 'Build & Deploy'
                }
            }

            steps {

                sh '''#!/bin/bash
set -euo pipefail

IMAGE="${ACR_LOGIN_SERVER}/${IMAGE_NAME}"

echo "Building Devops Agent frontend image..."

docker build \
    --file "${DOCKERFILE}" \
    --tag "${IMAGE}:${GIT_SHA}" \
    --tag "${IMAGE}:${IMAGE_TAG}" \
    .

echo "Pushing commit-specific image..."

docker push "${IMAGE}:${GIT_SHA}"

echo "Pushing latest image..."

docker push "${IMAGE}:${IMAGE_TAG}"

echo "Image build and push completed."
'''
            }
        }

        // ==================================================
        // 4. PULL IMAGE ON DEPLOYMENT SERVER
        // ==================================================

        stage('Pull Image on Server') {

            steps {

                withCredentials([
                    string(
                        credentialsId: 'AZURE_CLIENT_ID',
                        variable: 'AZURE_CLIENT_ID'
                    ),
                    string(
                        credentialsId: 'AZURE_CLIENT_SECRET',
                        variable: 'AZURE_CLIENT_SECRET'
                    )
                ]) {

                    sh '''#!/bin/bash
set -euo pipefail
set +x

echo "Authenticating deployment server with ACR..."

printf '%s' "$AZURE_CLIENT_SECRET" | ssh \
    -i "$SSH_KEY" \
    -o StrictHostKeyChecking=no \
    -o BatchMode=yes \
    "$SSH_USER@$SSH_HOST" \
    "docker login '$ACR_LOGIN_SERVER' \
        --username '$AZURE_CLIENT_ID' \
        --password-stdin"

echo "Pulling frontend image on deployment server..."

ssh \
    -i "$SSH_KEY" \
    -o StrictHostKeyChecking=no \
    -o BatchMode=yes \
    "$SSH_USER@$SSH_HOST" \
    "docker pull '$ACR_LOGIN_SERVER/$IMAGE_NAME:$IMAGE_TAG'"

echo "Image pulled successfully."
'''
                }
            }
        }

        // ==================================================
        // 5. RUN FRONTEND CONTAINER
        // Every runtime variable is defined in this Jenkinsfile.
        // Secrets are bound here from Jenkins credentials and sent to the container.
        // The server .env files are not read.
        // ==================================================

        stage('Run Frontend Container') {

            steps {

                withCredentials([
                    string(credentialsId: 'AZURE_CLIENT_ID', variable: 'AZURE_CLIENT_ID'),
                    string(credentialsId: 'AZURE_CLIENT_SECRET', variable: 'AZURE_CLIENT_SECRET'),
                    string(credentialsId: 'GITHUB_TOKEN', variable: 'GITHUB_TOKEN'),
                    string(credentialsId: 'AWS_BEARER_TOKEN_BEDROCK', variable: 'AWS_BEARER_TOKEN_BEDROCK'),
                    string(credentialsId: 'JENKINS_ADMIN_TOKEN', variable: 'JENKINS_ADMIN_TOKEN'),
                    string(credentialsId: 'JENKINS_PASSWORD', variable: 'JENKINS_PASSWORD'),
                    string(credentialsId: 'GRAFANA_METRICS_PASSWORD', variable: 'GRAFANA_METRICS_PASSWORD'),
                    string(credentialsId: 'GRAFANA_LOGS_PASSWORD', variable: 'GRAFANA_LOGS_PASSWORD'),
                    string(credentialsId: 'WINDOWS_SSH_PASSWORD', variable: 'WINDOWS_SSH_PASSWORD'),
                    string(credentialsId: 'OPS_INTERNAL_TOKEN', variable: 'OPS_INTERNAL_TOKEN'),
                    string(credentialsId: 'OPS_JWT_SECRET', variable: 'OPS_JWT_SECRET')
                ]) {

                    sh '''#!/bin/bash
set -euo pipefail
set +x

# Logic block: pack every frontend variable from this pipeline into one payload.
ENV_B64=$(python3 - <<'PY'
import base64
import os

keys = [
    "OPS_ENV", "APP_PUBLIC_URL", "OPS_AGENT_API_URL", "LLM_MODE", "LLM_HOSTED_BASE_URL",
    "LLM_HOSTED_MODEL", "LLM_HOSTED_CHAT_URL", "LLM_BEDROCK_MODEL", "LLM_BEDROCK_REGION",
    "LLM_ALLOW_FALLBACK", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET", "AZURE_TENANT_ID",
    "AZURE_KEY_VAULT_URL", "AZURE_SUBSCRIPTION_ID", "AZURE_ACR_NAME", "AZURE_KEYFILE_PATH",
    "MONGO_DB", "JENKINS_URL", "JENKINS_USER", "JENKINS_ADMIN_TOKEN", "JENKINS_PASSWORD",
    "PROMETHEUS_URL", "GRAFANA_METRICS_URL", "GRAFANA_METRICS_USER", "GRAFANA_METRICS_PASSWORD",
    "GRAFANA_LOGS_URL", "GRAFANA_LOGS_USER", "GRAFANA_LOGS_PASSWORD", "GITHUB_TOKEN",
    "AWS_BEARER_TOKEN_BEDROCK", "VM_PEM_DIR", "VM_SSH_USER", "VM_TEST_USER", "VM_TEST_PORT",
    "VM_HOST_SPROUTS_TEST_APP", "WINDOWS_SSH_PASSWORD", "OPS_INTERNAL_TOKEN", "OPS_JWT_SECRET",
    "TEAM_ALERT_EMAIL", "RELEASE_MONITOR_SECONDS", "FIX_AGENT_URL", "FIX_AGENT_TOKEN",
    "DECIDE_MODE", "FOLLOWUP_MODE",
]
lines = [f"{key}={os.environ.get(key, '')}" for key in keys]
print(base64.b64encode("\n".join(lines).encode()).decode())
PY
)

ssh \
    -i "$SSH_KEY" \
    -o StrictHostKeyChecking=no \
    -o BatchMode=yes \
    "$SSH_USER@$SSH_HOST" \
    "ACR_LOGIN_SERVER='$ACR_LOGIN_SERVER' \
     IMAGE_NAME='$IMAGE_NAME' \
     IMAGE_TAG='$IMAGE_TAG' \
     COMPOSE_IMAGE='$COMPOSE_IMAGE' \
     CONTAINER_NAME='$CONTAINER_NAME' \
     COMPOSE_SERVICE='$COMPOSE_SERVICE' \
     COMPOSE_CONTAINER='$COMPOSE_CONTAINER' \
     DEPLOY_DIR='$DEPLOY_DIR' \
     DOCKER_NETWORK='$DOCKER_NETWORK' \
     HEALTH_URL='$HEALTH_URL' \
     CONTAINER_PORT='$CONTAINER_PORT' \
     UI_MEMORY='$UI_MEMORY' \
     CONSOLE_BIND='$CONSOLE_BIND' \
     ENV_B64='$ENV_B64' \
     bash -s" <<'REMOTE_SCRIPT'

set -euo pipefail

IMAGE="$ACR_LOGIN_SERVER/$IMAGE_NAME:$IMAGE_TAG"
ENV_FILE="/tmp/${CONTAINER_NAME}.env"

echo "======================================"
echo "Starting Devops Agent frontend deployment"
echo "======================================"

# Logic block: mounts still come from the staging folder. Runtime env comes from Jenkins only.
if [ ! -d "$DEPLOY_DIR/creds" ]; then
    echo "ERROR: $DEPLOY_DIR/creds is missing."
    exit 1
fi

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "ERROR: Frontend image is not available."
    exit 1
fi

echo "Using image: $IMAGE"

docker tag "$IMAGE" "$COMPOSE_IMAGE:latest"
docker tag "$IMAGE" "$COMPOSE_IMAGE:$IMAGE_TAG"

# Logic block: stop the old compose container so the new one can bind the same port.
if [ -f "$DEPLOY_DIR/docker-compose.yml" ]; then
    (cd "$DEPLOY_DIR" && docker compose stop "$COMPOSE_SERVICE") >/dev/null 2>&1 || true
fi
docker rm -f "$CONTAINER_NAME" "$COMPOSE_CONTAINER" >/dev/null 2>&1 || true

docker network create "$DOCKER_NETWORK" >/dev/null 2>&1 || true
for api in devops-api sprouts-ops-devops-api-1; do
    if docker inspect "$api" >/dev/null 2>&1; then
        docker network connect "$DOCKER_NETWORK" "$api" >/dev/null 2>&1 || true
    fi
done

umask 077
printf '%s' "$ENV_B64" | base64 -d > "$ENV_FILE"

# Logic block: approval links use the server Tailscale address when the pipeline leaves APP_PUBLIC_URL empty.
if ! grep -q '^APP_PUBLIC_URL=.\+' "$ENV_FILE"; then
    PUBLIC_URL="http://$(tailscale ip -4):3847"
    grep -v '^APP_PUBLIC_URL=' "$ENV_FILE" > "${ENV_FILE}.next"
    printf 'APP_PUBLIC_URL=%s\n' "$PUBLIC_URL" >> "${ENV_FILE}.next"
    mv "${ENV_FILE}.next" "$ENV_FILE"
fi

echo "Starting frontend container from Jenkins variables..."

docker run -d \
    --name "$CONTAINER_NAME" \
    --network "$DOCKER_NETWORK" \
    --network-alias devops-ui \
    --restart unless-stopped \
    --memory "$UI_MEMORY" \
    --env-file "$ENV_FILE" \
    --add-host=host.docker.internal:host-gateway \
    -p "${CONSOLE_BIND}:${CONTAINER_PORT}:${CONTAINER_PORT}" \
    -v "$DEPLOY_DIR/Devops-Agent-Backend/config:/srv/Devops-Agent-Backend/config:ro" \
    -v "$DEPLOY_DIR/Devops-Sub-Agent:/srv/Devops-Sub-Agent:ro" \
    -v "$DEPLOY_DIR/creds:/creds:ro" \
    -v /var/run/tailscale:/var/run/tailscale:ro \
    "$IMAGE"

rm -f "$ENV_FILE" "${ENV_FILE}.next"

echo "Verifying frontend health at $HEALTH_URL ..."

ok=0
for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
    if curl -fsS -o /dev/null "$HEALTH_URL"; then
        ok=1
        break
    fi
    sleep 5
done

if [ "$ok" != "1" ]; then
    echo "ERROR: Frontend failed to become healthy."
    docker logs --tail 100 "$CONTAINER_NAME" || true
    exit 1
fi

echo "======================================"
echo "Frontend deployment completed"
echo "======================================"

docker ps --filter "name=$CONTAINER_NAME"

REMOTE_SCRIPT

echo "Frontend deployment command completed."
'''
                }
            }
        }
    }

    post {

        always {
            echo "Jenkins build #${BUILD_NUMBER} completed with status: ${currentBuild.currentResult}"
        }

        success {
            echo "Devops Agent frontend staging deployment SUCCESSFUL"
        }

        failure {
            echo "Devops Agent frontend staging deployment FAILED"
        }
    }
}
