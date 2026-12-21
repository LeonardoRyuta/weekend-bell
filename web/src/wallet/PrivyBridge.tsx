// Loaded lazily (only when Privy is configured and wanted). Renders Privy's provider and modal,
// and publishes the hooks we need into privyStore. It renders no UI of its own.
import { useEffect } from 'react';
import { PrivyProvider, useLogin, usePrivy } from '@privy-io/react-auth';
import { useCreateWallet, useSignRawHash } from '@privy-io/react-auth/extended-chains';
import { privyStore, type PrivyUserLike } from './privyStore';

function Registrar() {
  const { ready, authenticated, user, logout } = usePrivy();
  const { createWallet } = useCreateWallet();
  const { signRawHash } = useSignRawHash();
  const { login } = useLogin({
    onComplete: ({ user: u }) => privyStore.loginDone(u as unknown as PrivyUserLike),
    onError: (e) => privyStore.loginFailed(e),
  });

  useEffect(() => {
    privyStore.publish({
      ready,
      authenticated,
      user: (user as unknown as PrivyUserLike) ?? null,
      login: () => login(),
      logout,
      createWallet: (input) => createWallet(input),
      signRawHash: (input) => signRawHash(input),
    });
  }, [ready, authenticated, user, login, logout, createWallet, signRawHash]);
  return null;
}

export default function PrivyBridge({ appId }: { appId: string }) {
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ['google', 'email'],
        appearance: {
          theme: 'dark',
          accentColor: '#d4a64a',
          landingHeader: 'Sign in to Weekend Bell',
          loginMessage: 'Stellar testnet only. You get a test account with no real money in it.',
        },
        // We create a Stellar wallet ourselves after login; no EVM or Solana wallets. Its key owns the
        // user's Weekend Bell smart account and signs silently (no Privy confirm modal per trade):
        // everything is testnet, and Weekend Bell shows its own confirmation before each trade.
        embeddedWallets: { ethereum: { createOnLogin: 'off' }, solana: { createOnLogin: 'off' }, showWalletUIs: false },
      }}
    >
      <Registrar />
    </PrivyProvider>
  );
}
