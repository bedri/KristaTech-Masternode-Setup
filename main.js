const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const { Client } = require('ssh2');

const CLI_PATH = '/home/bedri/Coin-Projects/KristaTech-KRISTA/src/kristatech-cli';
const MASTERNODE_COLLATERAL = '4200';
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function encodeBase58(buffer) {
  let digits = [0];
  for (let i = 0; i < buffer.length; i++) {
    let carry = buffer[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let str = '';
  for (let i = 0; i < buffer.length && buffer[i] === 0; i++) {
    str += '1';
  }
  for (let i = digits.length - 1; i >= 0; i--) {
    str += BASE58_ALPHABET[digits[i]];
  }
  return str;
}

function generateValidMasternodeKeys() {
  // Uncompressed Mainnet WIF: version byte 43 (0x2b, starts with '2') + 32-byte CSPRNG secret + 4-byte double-SHA256 checksum
  const privKey = crypto.randomBytes(32);
  if (privKey.every((b) => b === 0)) privKey[31] = 1;
  const payload = Buffer.concat([Buffer.from([43]), privKey]);
  const h1 = crypto.createHash('sha256').update(payload).digest();
  const h2 = crypto.createHash('sha256').update(h1).digest();
  const wifBytes = Buffer.concat([payload, h2.subarray(0, 4)]);
  const ecdsaKey = encodeBase58(wifBytes);

  // 32-byte CSPRNG BLS12-381 scalar (< curve order r)
  const blsBuf = crypto.randomBytes(32);
  blsBuf[0] &= 0x3f;
  if (blsBuf.every((b) => b === 0)) blsBuf[31] = 1;
  const blsKey = blsBuf.toString('hex');

  return { ecdsaKey, blsKey };
}

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 1080,
    minWidth: 800,
    minHeight: 950,
    icon: path.join(__dirname, 'assets/logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    frame: true,
    titleBarStyle: 'default'
  });

  mainWindow.loadFile('index.html');
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});

// Helper to execute local CLI commands safely without a shell (prevents command injection)
function runLocalCli(args) {
  return new Promise((resolve, reject) => {
    execFile(CLI_PATH, args, { timeout: 15000 }, (error, stdout, stderr) => {
      if (error) {
        reject(stderr ? stderr.trim() : error.message);
      } else {
        resolve(stdout.trim());
      }
    });
  });
}

// IPC: Generate Keys locally
ipcMain.handle('generate-keys', async () => {
  try {
    const ecdsaKey = await runLocalCli(['createmasternodekey']);
    const blsKey = await runLocalCli(['createblsprivkey']);
    return { success: true, ecdsaKey, blsKey };
  } catch (err) {
    // Fallback if local CLI is not accessible or wallet is offline: use CSPRNG + Base58Check
    console.error("Local daemon keys generation failed, using CSPRNG Base58Check fallback", err);
    const { ecdsaKey, blsKey } = generateValidMasternodeKeys();
    return {
      success: true,
      ecdsaKey,
      blsKey,
      isFallback: true
    };
  }
});

// IPC: Get local wallet balance
ipcMain.handle('get-local-balance', async () => {
  try {
    const balanceStr = await runLocalCli(['getbalance']);
    const balance = parseFloat(balanceStr);
    return { success: true, balance };
  } catch (err) {
    return { success: false, error: err.toString() };
  }
});

// IPC: Send 4200 KRISTA collateral to a new address
ipcMain.handle('send-collateral', async (event, alias) => {
  try {
    const cleanAlias = String(alias || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(cleanAlias)) {
      throw new Error("Invalid Masternode alias. Use 1-32 alphanumeric characters, '-' or '_'.");
    }

    // 1. Generate new address labeled with the alias
    const address = await runLocalCli(['getnewaddress', cleanAlias]);
    if (!address) {
      throw new Error("Failed to generate a new wallet address.");
    }
    
    // 2. Send exactly 4200 KRISTA to that address (consensus nMasternodeCollateral = 4200 * COIN)
    const txid = await runLocalCli(['sendtoaddress', address, MASTERNODE_COLLATERAL]);
    if (!txid) {
      throw new Error("Failed to send collateral transaction.");
    }
    
    // 3. Wait a moment for wallet to process, then get transaction details to find vout
    await new Promise(resolve => setTimeout(resolve, 1000));
    const txInfoStr = await runLocalCli(['gettransaction', txid]);
    const txInfo = JSON.parse(txInfoStr);
    
    // Search details for the recipient address
    let vout = 0;
    if (txInfo && txInfo.details) {
      const match = txInfo.details.find(d => d.address === address && d.vout !== undefined);
      if (match) {
        vout = match.vout;
      }
    }
    
    return { success: true, txid, vout, address };
  } catch (err) {
    return { success: false, error: err.toString() };
  }
});

// IPC: Get transaction confirmations
ipcMain.handle('get-tx-confirmations', async (event, txid) => {
  try {
    const cleanTxid = String(txid || '').trim();
    if (!/^[0-9a-fA-F]{64}$/.test(cleanTxid)) {
      throw new Error("Invalid transaction ID format.");
    }
    const txInfoStr = await runLocalCli(['gettransaction', cleanTxid]);
    const txInfo = JSON.parse(txInfoStr);
    const confirmations = txInfo.confirmations !== undefined ? txInfo.confirmations : 0;
    return { success: true, confirmations };
  } catch (err) {
    return { success: false, confirmations: 0, error: err.toString() };
  }
});

// Main SSH Installer Routine
ipcMain.handle('start-installation', (event, config) => {
  return new Promise((resolve) => {
    const conn = new Client();
    const log = (msg, type = 'info') => {
      event.sender.send('install-log', { msg, type });
    };
    const progress = (percent) => {
      event.sender.send('install-progress', percent);
    };

    log(`Starting SSH connection to ${config.host}:${config.port || 22}...`, 'status');
    progress(5);

    const connectionConfig = {
      host: config.host,
      port: parseInt(config.port) || 22,
      username: config.username || 'root',
    };

    if (config.authType === 'password') {
      connectionConfig.password = config.password;
    } else {
      try {
        connectionConfig.privateKey = fs.readFileSync(config.keyPath);
        if (config.keyPassphrase) {
          connectionConfig.passphrase = config.keyPassphrase;
        }
      } catch (err) {
        log(`Failed to read SSH private key file: ${err.message}`, 'error');
        resolve({ success: false, error: 'SSH Key file error' });
        return;
      }
    }

    conn.on('ready', () => {
      log('SSH Connection Established successfully!', 'success');
      progress(15);
      
      // Step-by-step remote install script runner
      runInstallerSteps(conn, config, log, progress)
        .then((result) => {
          conn.end();
          resolve(result);
        })
        .catch((err) => {
          log(`Installation failed: ${err}`, 'error');
          conn.end();
          resolve({ success: false, error: err });
        });
    });

    conn.on('error', (err) => {
      log(`SSH Connection Error: ${err.message}`, 'error');
      resolve({ success: false, error: err.message });
    });

    conn.connect(connectionConfig);
  });
});

// Executes commands sequentially on the remote VPS
function sshExec(conn, cmd, log) {
  return new Promise((resolve, reject) => {
    log(`Running: ${cmd}`, 'cmd');
    conn.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let outBuffer = '';
      let errBuffer = '';
      stream.on('close', (code, signal) => {
        if (code === 0) {
          resolve(outBuffer);
        } else {
          reject(`Command failed with code ${code}. ${errBuffer}`);
        }
      }).on('data', (data) => {
        const str = data.toString();
        outBuffer += str;
        // Clean line ends and log stdout
        str.split('\n').forEach(line => {
          if (line.trim()) log(`[Remote] ${line}`, 'stdout');
        });
      }).stderr.on('data', (data) => {
        const str = data.toString();
        errBuffer += str;
        str.split('\n').forEach(line => {
          if (line.trim()) log(`[Remote Error] ${line}`, 'stderr');
        });
      });
    });
  });
}

// Remote setup pipeline
async function runInstallerSteps(conn, config, log, progress) {
  // 1. System Info Check
  log('Checking VPS OS distribution...', 'info');
  const osInfo = await sshExec(conn, 'cat /etc/os-release | grep -E "^(ID|VERSION_ID)="', log);
  log(`Detected VPS Platform: ${osInfo.replace(/\n/g, ' ')}`, 'info');
  progress(20);

  // 2. APT Update
  log('Updating APT repositories (this may take a moment)...', 'info');
  await sshExec(conn, 'sudo apt-get update -y', log);
  progress(30);

  // 3. Dependencies Installation
  log('Installing required daemon dependencies (boost, ssl, event, build-essential)...', 'info');
  const depsCmd = 'sudo apt-get install -y build-essential libtool autotools-dev autoconf pkg-config libssl-dev libevent-dev bsdmainutils libboost-system-dev libboost-filesystem-dev libboost-chrono-dev libboost-program-options-dev libboost-thread-dev libminiupnpc-dev libzmq3-dev libdb++-dev';
  await sshExec(conn, depsCmd, log);
  progress(45);

  // 4. Create Dir and Bin Paths
  log('Preparing directories on the VPS...', 'info');
  await sshExec(conn, 'mkdir -p ~/.kristatech && mkdir -p ~/bin', log);
  progress(50);

  // 5. Transfer local binaries via SFTP
  log('Uploading local daemon binaries to VPS via SFTP...', 'info');
  const binDir = '/home/bedri/Coin-Projects/KristaTech-KRISTA/src';
  const daemonLocal = path.join(binDir, 'kristatechd');
  const cliLocal = path.join(binDir, 'kristatech-cli');

  if (!fs.existsSync(daemonLocal) || !fs.existsSync(cliLocal)) {
    throw new Error(`Local binaries not found in ${binDir}. Please compile KristaTech-KRISTA first.`);
  }

  await uploadFile(conn, daemonLocal, '/tmp/kristatechd', log, (p) => {
    progress(50 + Math.floor(p * 0.15)); // Upload is 50-65%
  });
  log('kristatechd uploaded to /tmp/kristatechd successfully!', 'success');

  await uploadFile(conn, cliLocal, '/tmp/kristatech-cli', log, (p) => {
    progress(65 + Math.floor(p * 0.10)); // Upload is 65-75%
  });
  log('kristatech-cli uploaded to /tmp/kristatech-cli successfully!', 'success');

  // Install binaries into /usr/local/bin with sudo so non-root SSH users succeed
  await sshExec(conn, 'sudo install -m 0755 /tmp/kristatechd /tmp/kristatech-cli /usr/local/bin/ && rm -f /tmp/kristatechd /tmp/kristatech-cli', log);
  progress(78);

  // 6. Write Configuration Files
  log('Generating configuration files on remote VPS...', 'info');
  
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(String(config.alias || '')) ||
      !/^[1-9A-HJ-NP-Za-km-z]{50,52}$/.test(String(config.ecdsaKey || '')) ||
      !/^[0-9a-fA-F]{64}$/.test(String(config.blsKey || ''))) {
    throw new Error('Invalid Masternode alias, ECDSA WIF key, or BLS key format.');
  }

  // Cryptographically strong RPC Password
  const rpcPass = crypto.randomBytes(24).toString('hex');
  const confContent = `masternode=1
listen=1
txindex=1
server=1
daemon=1
externalip=${config.host}
masternodeaddr=${config.host}:27999
rpcuser=kristarpc
rpcpassword=${rpcPass}
rpcallowip=127.0.0.1
maxconnections=125
`;

  const escapedConf = confContent.replace(/'/g, "'\\''");
  await sshExec(conn, `echo '${escapedConf}' > ~/.kristatech/kristatech.conf`, log);
  log('kristatech.conf written successfully on remote host.', 'success');

  // activemasternode.conf
  const mnConfigContent = `# Activemasternode config file\n# Format: alias activemasternodeprivkey [bls_privkey_hex]\n${config.alias} ${config.ecdsaKey} ${config.blsKey}\n`;
  const escapedMnConfig = mnConfigContent.replace(/'/g, "'\\''");
  await sshExec(conn, `echo '${escapedMnConfig}' > ~/.kristatech/activemasternode.conf`, log);
  log('activemasternode.conf written successfully on remote host.', 'success');
  progress(85);

  // 7. Start the daemon remote
  log('Launching kristatechd on the VPS...', 'info');
  // Check if it's already running and stop
  try {
    await sshExec(conn, 'kristatech-cli stop', log);
    await new Promise(r => setTimeout(r, 2000));
  } catch (e) {
    // Ignore error if not running
  }

  await sshExec(conn, 'kristatechd -daemon', log);
  log('Daemon started successfully on VPS.', 'success');
  progress(90);

  // 8. Wait & Check sync progress
  log('Waiting for daemon initialization (10 seconds)...', 'info');
  await new Promise(r => setTimeout(r, 10000));

  log('Querying network state...', 'info');
  const chainInfo = await sshExec(conn, 'kristatech-cli getblockchaininfo', log);
  log(`Sync status verified: ${chainInfo.substring(0, 150)}...`, 'success');

  // 9. Fund remote Masternode wallet with 1.0 KRISTA for SEC-12 on-chain pings (SendOnChainPing)
  try {
    log('Generating remote Masternode ping funding address...', 'info');
    const remotePingAddr = (await sshExec(conn, 'kristatech-cli getnewaddress "mn_ping_fund"', log)).trim();
    if (/^[A-Za-z0-9]{25,90}$/.test(remotePingAddr)) {
      const pingTxid = await runLocalCli(['sendtoaddress', remotePingAddr, '1.0']);
      if (pingTxid) {
        log(`Sent 1.0 KRISTA on-chain ping funding to remote Masternode (${remotePingAddr}), txid: ${pingTxid}`, 'success');
      }
    }
  } catch (pingFundErr) {
    log(`Note: Automatic 1.0 KRISTA ping funding skipped (${pingFundErr}). Controller startmasternode will broadcast initial on-chain ping.`, 'info');
  }

  progress(100);

  return { success: true, rpcPass };
}

// Upload file helper using SFTP
function uploadFile(conn, localPath, remotePath, log, onProgress) {
  return new Promise((resolve, reject) => {
    log(`Uploading ${path.basename(localPath)} -> ${remotePath}...`, 'info');
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      
      const stats = fs.statSync(localPath);
      const fileSize = stats.size;
      
      const readStream = fs.createReadStream(localPath);
      const writeStream = sftp.createWriteStream(remotePath);
      
      let bytesTransferred = 0;
      
      readStream.on('data', (chunk) => {
        bytesTransferred += chunk.length;
        const percent = bytesTransferred / fileSize;
        onProgress(percent);
      });
      
      writeStream.on('close', () => {
        resolve();
      });
      
      writeStream.on('error', (err) => {
        reject(err);
      });
      
      readStream.pipe(writeStream);
    });
  });
}
