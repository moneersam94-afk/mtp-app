export function web3Enabled() {
  return process.env.WEB3_ENABLED === 'true';
}
export function walletConnectProject() {
  return process.env.WALLETCONNECT_PROJECT_ID || '';
}
export function web3DirectDepositEnabled() {
  return web3Enabled() && process.env.WEB3_DIRECT_DEPOSIT_ENABLED === 'true';
}
