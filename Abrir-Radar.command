#!/bin/zsh
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Instale Node.js 22 ou superior para abrir o Radar."
  read -r "?Pressione Enter para fechar."
  exit 1
fi
if [[ ! -f node_modules/next/dist/bin/next ]]; then
  npm exec --yes --package=pnpm@11.25.0 -- pnpm install --frozen-lockfile || exit 1
fi
if [[ ! -f .env.local ]]; then
  echo "Abra http://127.0.0.1:3014/configuracao para conectar o Supabase."
  WATCHPACK_POLLING=true node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 3014
  exit $?
fi
if [[ ! -f .next/standalone/server.js ]]; then
  npm run build || exit 1
fi
mkdir -p .next/standalone/.next
cp -R public .next/standalone/
cp -R .next/static .next/standalone/.next/
echo "Abra http://127.0.0.1:3014"
echo "Mantenha esta janela aberta enquanto usa o Radar."
PORT=3014 HOSTNAME=127.0.0.1 node --env-file=.env.local .next/standalone/server.js
