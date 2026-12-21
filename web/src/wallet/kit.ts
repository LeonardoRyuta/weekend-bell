// Stellar Wallets Kit (stellarwalletskit.dev): one picker for Varial (formerly Freighter), xBull,
// Lobstr, Albedo, Rabet and Hana. Imported lazily so the kit only loads when someone uses it.
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { Networks, SwkAppDarkTheme } from '@creit.tech/stellar-wallets-kit/types';
import { VarialModule } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { xBullModule } from '@creit.tech/stellar-wallets-kit/modules/xbull';
import { LobstrModule } from '@creit.tech/stellar-wallets-kit/modules/lobstr';
import { AlbedoModule } from '@creit.tech/stellar-wallets-kit/modules/albedo';
import { RabetModule } from '@creit.tech/stellar-wallets-kit/modules/rabet';
import { HanaModule } from '@creit.tech/stellar-wallets-kit/modules/hana';

let ready = false;

function init(networkPassphrase: string): void {
  if (ready) return;
  StellarWalletsKit.init({
    modules: [new VarialModule(), new xBullModule(), new LobstrModule(), new AlbedoModule(), new RabetModule(), new HanaModule()],
    network: networkPassphrase as Networks,
    theme: {
      ...SwkAppDarkTheme,
      background: '#152338',
      'background-secondary': '#101b2b',
      primary: '#d4a64a',
      'primary-foreground': '#101b2b',
      border: '#26384f',
      'font-family': "'IBM Plex Sans', system-ui, sans-serif",
    },
    authModal: { showInstallLabel: true, hideUnsupportedWallets: false },
  });
  ready = true;
}

/** The kit rejects with plain { code, message } objects; turn them into Errors. */
function asError(e: unknown): Error {
  if (e instanceof Error) return e;
  const m = (e as { message?: string })?.message;
  return new Error(m ?? String(e));
}

/** Opens the kit's wallet picker. Resolves with the chosen address and the wallet's name. */
export async function openWalletPicker(networkPassphrase: string): Promise<{ address: string; walletName: string }> {
  init(networkPassphrase);
  StellarWalletsKit.setNetwork(networkPassphrase as Networks);
  try {
    const { address } = await StellarWalletsKit.authModal();
    let walletName = 'your wallet';
    try {
      walletName = StellarWalletsKit.selectedModule.productName;
    } catch {
      /* keep the generic name */
    }
    try {
      const net = await StellarWalletsKit.getNetwork();
      if (net.networkPassphrase && net.networkPassphrase !== networkPassphrase) {
        throw new Error(`${walletName} is not on Stellar testnet. Switch it to Testnet and connect again.`);
      }
    } catch (e) {
      // Some wallets cannot report their network; only a definite mismatch is an error.
      if (e instanceof Error && e.message.includes('not on Stellar testnet')) throw e;
    }
    return { address, walletName };
  } catch (e) {
    throw asError(e);
  }
}

export async function kitSign(txXdr: string, networkPassphrase: string, address: string): Promise<string> {
  init(networkPassphrase);
  try {
    const { signedTxXdr } = await StellarWalletsKit.signTransaction(txXdr, { networkPassphrase, address });
    return signedTxXdr;
  } catch (e) {
    throw asError(e);
  }
}

export async function kitDisconnect(): Promise<void> {
  if (!ready) return;
  await StellarWalletsKit.disconnect().catch(() => undefined);
}
