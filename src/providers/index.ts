import { ServerlessProvider } from './base';
import { AliyunProvider } from './aliyun';
import { TencentProvider } from './tencent';
import { VolcengineProvider } from './volcengine';
import { AWSProvider } from './aws';
import { CloudflareProvider } from './cloudflare';
import { CloudProvider, ProviderContext, ProviderEvent } from '../types';

const providers: Map<CloudProvider, () => ServerlessProvider> = new Map();

export function registerProvider(provider: ServerlessProvider): void {
  providers.set(provider.name, () => provider);
}

export function getProvider(name: CloudProvider): ServerlessProvider | undefined {
  return providers.get(name)?.();
}

export function detectProvider(
  rawEvent: ProviderEvent,
  rawContext: ProviderContext,
): ServerlessProvider | undefined {
  if (!rawContext) return undefined;
  let match: ServerlessProvider | undefined;
  for (const create of providers.values()) {
    const provider = create();
    if (provider.detect(rawEvent, rawContext)) {
      // Never let registration order decide an ambiguous invocation.
      if (match) return undefined;
      match = provider;
    }
  }
  return match;
}

export function getAllProviders(): Map<CloudProvider, ServerlessProvider> {
  return new Map(Array.from(providers, ([name, create]) => [name, create()]));
}

registerProvider(new AliyunProvider());
// SCF selects its response dialect during normalization. Keep that state local
// to a single invocation, including when two handlers overlap on a warm host.
providers.set('tencent', () => new TencentProvider());
registerProvider(new VolcengineProvider());
registerProvider(new AWSProvider());
registerProvider(new CloudflareProvider());

export { ServerlessProvider } from './base';
export { AliyunProvider } from './aliyun';
export { TencentProvider } from './tencent';
export { VolcengineProvider } from './volcengine';
export { AWSProvider } from './aws';
export { CloudflareProvider } from './cloudflare';
