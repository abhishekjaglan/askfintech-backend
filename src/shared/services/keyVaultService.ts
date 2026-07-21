/**
 * Key Vault Service
 * Simple wrapper around Azure Key Vault secret retrieval.
 * Used at startup (in Container Apps) to fetch secrets for Redis / AI Search
 * that aren't wired in via ACA secretRef. Not used for local dev — local dev
 * reads plain values straight from the .env file instead.
 */

import { SecretClient } from '@azure/keyvault-secrets';
import { DefaultAzureCredential } from '@azure/identity';
import { config } from '../utils/config.js';
import { logger } from '../utils/logger.js';

export class KeyVaultService {
    private readonly logger = logger;
    private readonly client: SecretClient;

    constructor() {
        const credential = config.managed_identity_client_id
            ? new DefaultAzureCredential({ managedIdentityClientId: config.managed_identity_client_id })
            : new DefaultAzureCredential();

        this.client = new SecretClient(config.key_vault_uri, credential);
    }

    /**
     * Fetch a secret's value by name from kv-fai-eus-dev.
     */
    public async getSecret(name: string): Promise<string> {
        const secret = await this.client.getSecret(name);
        if (!secret.value) {
            throw new Error(`Key Vault secret "${name}" has no value`);
        }
        this.logger.info(`[KeyVault] Fetched secret "${name}"`);
        return secret.value;
    }
}

export const keyVaultService = new KeyVaultService();
