// ADR 0002: an agent token is `rpl_` plus 43 base64url characters. Here, so that the daemon that
// issues one and the operator CLI that receives one judge it by the same rule.
const agentTokenFormat = /^rpl_[A-Za-z0-9_-]{43}$/;

export const isAgentTokenText = (text: string): boolean => agentTokenFormat.test(text);
