name: Build Windows EXE

on:
  workflow_dispatch:

env:
  FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: true

jobs:
  build-windows:
    runs-on: windows-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Install dependencies
        shell: cmd
        run: npm install --legacy-peer-deps --no-audit --no-fund

      - name: Build frontend and server bundle
        run: npm run build:windows

      - name: Package standalone DialBridge.exe
        run: npx --yes @yao-pkg/pkg release-windows/dialbridge-server.cjs --targets node20-win-x64 --output release-windows/DialBridge.exe

      - name: Remove intermediate server bundle
        shell: pwsh
        run: Remove-Item -Force release-windows/dialbridge-server.cjs -ErrorAction SilentlyContinue

      - name: Create DialBridge-Windows.zip
        shell: pwsh
        run: Compress-Archive -Path release-windows/* -DestinationPath DialBridge-Windows.zip -Force

      - name: Upload Windows package
        uses: actions/upload-artifact@v4
        with:
          name: DialBridge-Windows
          path: DialBridge-Windows.zip
