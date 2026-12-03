# KristaTech Masternode Setup Wizard

Electron desktop wizard for deploying and configuring **KTDIP3 Single-IP Multi-Masternodes** on Ubuntu VPS hosts for **KristaTech (`KRISTA` v2.3.1.0, `PROTOCOL_VERSION = 71009`)**.

## Architecture & Alignment (v2.3.1.0 / KTDIP3 / KTIP-0016)

- **Cold/Hot Isolation:**
  - Hot VPS stores active operator keys exclusively in `~/.kristatech/activemasternode.conf` (`0600`), never inside `kristatech.conf`.
  - Cold Controller wallet manages collateral (`4,200 KRISTA`), aliases, and drafts natively in `wallet.dat` (`mnmeta`) and registers on-chain via `protx register` + `protx set_alias` (`ProRegTx v2` with BLS Proof-of-Possession).
  - Hot VPS runs with `masternode=1`, `v2transport=1`, `txindex=1`, `-blockmaxsize=500000`, and supports hosting multiple Masternode identities behind one IPv4 address (`port 27999`).
- **KTIP-0016 Role Separation:**
  - `4,200 KRISTA` Masternodes are excluded from the 10-seat ADAM miner committee and focus exclusively on LLMQ BFT quorum signing (`up to 35%`, `M/25` early-MN ramp-in), the Passive MN queue (`10%`), and PoBLS Coordinator duties (`3% PoS`).
  - Legacy P2P/on-chain pings are retired; rewards accrue deterministically via KTIP-0015 (`rewarddb`) with PoSe health scoring (`-5` signer/coordinator recovery, `+5` missed primary coordinator penalty).

## Usage

```bash
npm install
npm start
```

> **Note:** Bundled Linux daemon binaries (`kristatechd`, `kristatech-cli`, `kristatech-tx` v2.3.1.0 / Proto `71009`) are located in the project root and uploaded automatically to the remote VPS. You can override the binary directory via `KRISTATECH_BIN_DIR` / `KRISTATECH_CLI_PATH`, or download official binaries from [KristaTech Releases](https://github.com/bedri/KristaTech-KRISTA/releases).
