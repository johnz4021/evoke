// Where things are said about a flow: on its page, or in the agent's chat (`asks`). The page never asks which agent it
// is: the server says what it needs to know.
import type { PageAgent } from './types';

export const DEFAULT_AGENT: PageAgent = { name: 'Claude', asks: 'page' };

/**
 * Once the server has said questions are taken on the page they stay there for this connection: an HTTP response sent
 * before the agent paired can arrive after the socket said so, and mustn't send questions back to the chat. The
 * page's own default (`DEFAULT_AGENT`, before the server has said anything) always gives way.
 */
export function updatedAgent(current: PageAgent, incoming?: PageAgent): PageAgent {
  return current !== DEFAULT_AGENT && current.asks === 'page' && incoming?.asks === 'chat' ? current : incoming ?? current;
}

export const asksInChat = (agent: PageAgent): boolean => agent.asks === 'chat';
