// Step Elements
const step1 = document.getElementById('step-1');
const step2 = document.getElementById('step-2');
const step3 = document.getElementById('step-3');
const step4 = document.getElementById('step-4');

// Indicators
const ind1 = document.getElementById('indicator-1');
const ind2 = document.getElementById('indicator-2');
const ind3 = document.getElementById('indicator-3');
const ind4 = document.getElementById('indicator-4');

// Buttons
const btnNext1 = document.getElementById('next-1');
const btnBack2 = document.getElementById('back-2');
const btnStartInstall = document.getElementById('start-install');
const btnGenerateKeys = document.getElementById('btn-generate-keys');
const btnClearTerminal = document.getElementById('terminal-clear');
const btnCopyConf = document.getElementById('btn-copy-conf');
const btnFinish = document.getElementById('btn-finish');
const btnRestartWizard = document.getElementById('btn-restart-wizard');
const installFailActions = document.getElementById('install-fail-actions');

// Inputs VPS
const vpsHost = document.getElementById('vps-host');
const vpsPort = document.getElementById('vps-port');
const vpsUsername = document.getElementById('vps-username');
const authPassword = document.getElementById('auth-password');
const authKey = document.getElementById('auth-key');
const vpsPassword = document.getElementById('vps-password');
const vpsKeypath = document.getElementById('vps-keypath');
const groupPassword = document.getElementById('group-password');
const groupKey = document.getElementById('group-key');

// Inputs MN Config
const mnAlias = document.getElementById('mn-alias');
const mnEcdsa = document.getElementById('mn-ecdsa-privkey');
const mnBls = document.getElementById('mn-bls-privkey');
const mnTxid = document.getElementById('mn-txid');
const mnIndex = document.getElementById('mn-index');

// Progress & Logs
const progressStatus = document.getElementById('progress-status');
const progressPercentage = document.getElementById('progress-percentage');
const progressFill = document.getElementById('progress-fill');
const terminalOutput = document.getElementById('terminal-output');
const localConfLine = document.getElementById('local-conf-line');

// Collateral Mode Elements
const colManual = document.getElementById('collateral-manual');
const colAuto = document.getElementById('collateral-auto');
const groupColAuto = document.getElementById('group-collateral-auto');
const localWalletBalance = document.getElementById('local-wallet-balance');
const btnRefreshBalance = document.getElementById('btn-refresh-balance');
const btnSendCollateral = document.getElementById('btn-send-collateral');
const rpcStatusBox = document.getElementById('rpc-status-box');
const rpcStatusText = document.getElementById('rpc-status-text');

let confirmationIntervalId = null;
let isCollateralConfirmed = false;

// State Config Data
let setupConfig = {};

// Handle Collateral Funding Mode Toggles
colManual.addEventListener('change', () => {
  groupColAuto.classList.add('hidden');
  mnTxid.readOnly = false;
  mnIndex.readOnly = false;
  btnStartInstall.disabled = false;
  stopConfirmationPolling();
});

colAuto.addEventListener('change', () => {
  groupColAuto.classList.remove('hidden');
  mnTxid.readOnly = true;
  mnIndex.readOnly = true;
  
  if (!isCollateralConfirmed) {
    btnStartInstall.disabled = true; // Block until confirmed
  }
  updateLocalBalance();
});

async function updateLocalBalance() {
  localWalletBalance.innerText = 'Loading...';
  try {
    const res = await window.electronAPI.getLocalBalance();
    if (res.success) {
      localWalletBalance.innerText = `${res.balance.toFixed(8)} KRISTA`;
      localWalletBalance.dataset.balance = res.balance;
    } else {
      localWalletBalance.innerText = 'Offline / Error';
      localWalletBalance.dataset.balance = 0;
    }
  } catch (err) {
    localWalletBalance.innerText = 'Offline / Error';
    localWalletBalance.dataset.balance = 0;
  }
}

btnRefreshBalance.addEventListener('click', updateLocalBalance);

function stopConfirmationPolling() {
  if (confirmationIntervalId) {
    clearInterval(confirmationIntervalId);
    confirmationIntervalId = null;
  }
}

btnSendCollateral.addEventListener('click', async () => {
  const alias = mnAlias.value.trim();
  if (!alias) {
    alert('Please enter a Masternode Alias first (so we can label the address).');
    mnAlias.focus();
    return;
  }

  // Check balance (4200 KRISTA collateral + tx fee reserve; hot KTDIP3 VPS requires 0 balance)
  const balance = parseFloat(localWalletBalance.dataset.balance || 0);
  if (balance < 4200.1) {
    alert(`Insufficient balance. Local wallet has ${balance} KRISTA, but at least 4200.1 KRISTA (4200 collateral + fee reserve) is required.`);
    return;
  }

  const confirmSend = confirm(`Are you sure you want to send exactly 4200 KRISTA from your local wallet to fund masternode "${alias}"?`);
  if (!confirmSend) return;

  btnSendCollateral.disabled = true;
  colManual.disabled = true;
  colAuto.disabled = true;
  
  rpcStatusBox.className = 'rpc-status-box loading';
  rpcStatusBox.classList.remove('hidden');
  rpcStatusText.innerText = 'Generating address & sending transaction...';

  try {
    const res = await window.electronAPI.sendCollateral(alias);
    if (res.success) {
      mnTxid.value = res.txid;
      mnIndex.value = res.vout;
      setupConfig.collateralAddress = res.address;
      
      rpcStatusText.innerText = `Collateral sent! Address: ${res.address}\nTXID: ${res.txid}\nWaiting for 15 confirmations (Current: 0/15)...`;
      
      // Start polling confirmations
      pollConfirmations(res.txid);
    } else {
      throw new Error(res.error || 'Unknown RPC error.');
    }
  } catch (err) {
    rpcStatusBox.className = 'rpc-status-box error';
    rpcStatusText.innerText = `Error: ${err.message}`;
    btnSendCollateral.disabled = false;
    colManual.disabled = false;
    colAuto.disabled = false;
  }
});

function pollConfirmations(txid) {
  stopConfirmationPolling();
  
  let currentConfirmations = 0;
  
  const check = async () => {
    try {
      const res = await window.electronAPI.getTxConfirmations(txid);
      if (res.success) {
        currentConfirmations = res.confirmations;
        
        if (currentConfirmations >= 15) {
          isCollateralConfirmed = true;
          rpcStatusBox.className = 'rpc-status-box success';
          rpcStatusText.innerText = `Collateral transaction confirmed! (${currentConfirmations}/15 confirmations)`;
          btnStartInstall.disabled = false; // Enable install button!
          colManual.disabled = false;
          colAuto.disabled = false;
          stopConfirmationPolling();
        } else {
          rpcStatusText.innerText = `Collateral sent! Waiting for confirmations... (${currentConfirmations}/15)`;
        }
      }
    } catch (err) {
      console.error('Error polling confirmations:', err);
    }
  };
  
  // Run once immediately
  check();
  // Poll every 10 seconds
  confirmationIntervalId = setInterval(check, 10000);
}


// Handle Auth Type Toggles
authPassword.addEventListener('change', () => {
  groupPassword.classList.remove('hidden');
  groupKey.classList.add('hidden');
});

authKey.addEventListener('change', () => {
  groupPassword.classList.add('hidden');
  groupKey.classList.remove('hidden');
});

// Navigate Step 1 -> Step 2
btnNext1.addEventListener('click', () => {
  // Validate Step 1
  if (!vpsHost.value.trim()) {
    alert('Please enter the remote VPS IP Address.');
    vpsHost.focus();
    return;
  }
  if (!vpsPort.value) {
    alert('Please enter the SSH Port.');
    vpsPort.focus();
    return;
  }
  if (!vpsUsername.value.trim()) {
    alert('Please enter the SSH Username.');
    vpsUsername.focus();
    return;
  }

  const isPassword = authPassword.checked;
  if (isPassword && !vpsPassword.value) {
    alert('Please enter the VPS Password.');
    vpsPassword.focus();
    return;
  }
  if (!isPassword && !vpsKeypath.value.trim()) {
    alert('Please enter the local SSH Private Key Path.');
    vpsKeypath.focus();
    return;
  }

  // Save Step 1 Data
  setupConfig.host = vpsHost.value.trim();
  setupConfig.port = vpsPort.value;
  setupConfig.username = vpsUsername.value.trim();
  setupConfig.authType = isPassword ? 'password' : 'key';
  setupConfig.password = vpsPassword.value;
  setupConfig.keyPath = vpsKeypath.value.trim();

  // Transition Step
  transitionToStep(2);
});

// Navigate Step 2 -> Back to 1
btnBack2.addEventListener('click', () => {
  transitionToStep(1);
});

// Generate Keys locally
btnGenerateKeys.addEventListener('click', async () => {
  btnGenerateKeys.disabled = true;
  btnGenerateKeys.innerText = 'Generating...';

  try {
    const res = await window.electronAPI.generateKeys();
    if (res.success) {
      mnEcdsa.value = res.ecdsaKey;
      mnBls.value = res.blsKey;
      setupConfig.blsPub = res.blsPub || '';
      setupConfig.blsPoP = res.blsPoP || '';
      if (res.isFallback) {
        addLogLine('System generated local fallback random keys (wallet daemon offline; run protx bls_pop before registering).', 'stderr');
      } else if (setupConfig.blsPub && setupConfig.blsPoP) {
        addLogLine('Successfully generated ECDSA and KTDIP3 BLS operator keypair + PoP from local daemon.', 'success');
      } else {
        addLogLine('Successfully generated ECDSA and BLS private keys from local daemon.', 'success');
      }
    }
  } catch (err) {
    alert('Error generating keys: ' + err.message);
  } finally {
    btnGenerateKeys.disabled = false;
    btnGenerateKeys.innerText = 'Generate Keys';
  }
});

// Begin Setup Execution (Step 2 -> Step 3)
btnStartInstall.addEventListener('click', async () => {
  // Validate Collateral Confirmation if Auto Mode
  if (colAuto.checked && !isCollateralConfirmed) {
    alert('Please wait for the collateral transaction to reach 15 confirmations.');
    return;
  }

  // Validate Step 2
  if (!mnAlias.value.trim()) {
    alert('Please enter a Masternode Alias.');
    mnAlias.focus();
    return;
  }
  if (!mnEcdsa.value.trim()) {
    alert('Please generate or enter your Masternode ECDSA Private Key.');
    mnEcdsa.focus();
    return;
  }
  if (!mnBls.value.trim()) {
    alert('Please generate or enter your Masternode BLS Private Key.');
    mnBls.focus();
    return;
  }
  if (!mnTxid.value.trim()) {
    alert('Please enter your Collateral Transaction ID.');
    mnTxid.focus();
    return;
  }
  if (mnIndex.value === '') {
    alert('Please enter the Collateral Output Index.');
    mnIndex.focus();
    return;
  }

  // Populate config
  setupConfig.alias = mnAlias.value.trim();
  setupConfig.ecdsaKey = mnEcdsa.value.trim();
  setupConfig.blsKey = mnBls.value.trim();
  setupConfig.txid = mnTxid.value.trim();
  setupConfig.index = mnIndex.value;

  // Navigate to installer terminal logs
  transitionToStep(3);
  
  // Clear any old logs
  terminalOutput.innerHTML = '';
  addLogLine('Installation session started.', 'system');

  // Trigger main install process
  try {
    const result = await window.electronAPI.startInstallation(setupConfig);
    if (result.success) {
      // Build KTDIP3 Cold Controller proRegTx / mnmeta commands inside Step 4 textarea
      const ownerAddr = setupConfig.collateralAddress || '<OWNER_ADDR>';
      const opPub = setupConfig.blsPub || '<OP_BLS_PUB>';
      const opPoP = setupConfig.blsPoP || '<OP_BLS_POP>';
      const cmdLines = [
        '# 1. Register deterministic KTDIP3 Masternode on-chain (Cold Controller Wallet):',
        `kristatech-cli protx register ${setupConfig.txid} ${setupConfig.index} ${setupConfig.host}:27999 ${ownerAddr} ${opPub} <VOTING_ADDR> 0 <PAYOUT_ADDR> ${opPoP}`,
        '# 2. Save local alias in wallet.dat (mnmeta):',
        `kristatech-cli protx set_alias ${setupConfig.txid}:${setupConfig.index} ${setupConfig.alias}`,
        '# 3. Verify active deterministic status:',
        'kristatech-cli protx list detailed'
      ];
      if (!setupConfig.blsPub || !setupConfig.blsPoP) {
        cmdLines.unshift('# Note: Generate <OP_BLS_PUB> and <OP_BLS_POP> via: kristatech-cli protx bls_pop <BLS_SECRET_HEX>');
      }
      localConfLine.value = cmdLines.join('\n');
      
      addLogLine('Installation process successfully complete!', 'success');
      setTimeout(() => {
        transitionToStep(4);
      }, 1500);
    } else {
      addLogLine(`Deployment failed: ${result.error}`, 'error');
      installFailActions.classList.remove('hidden');
    }
  } catch (err) {
    addLogLine(`Runtime error: ${err.message}`, 'error');
    installFailActions.classList.remove('hidden');
  }
});

// Restart Wizard on Failure
btnRestartWizard.addEventListener('click', () => {
  installFailActions.classList.add('hidden');
  transitionToStep(2);
});

// Terminal actions
btnClearTerminal.addEventListener('click', () => {
  terminalOutput.innerHTML = '';
});

// Copy KTDIP3 commands to clipboard
btnCopyConf.addEventListener('click', async () => {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(localConfLine.value);
    } else {
      localConfLine.select();
      document.execCommand('copy');
    }
  } catch {
    localConfLine.select();
    document.execCommand('copy');
  }
  btnCopyConf.innerText = 'Copied!';
  setTimeout(() => {
    btnCopyConf.innerText = 'Copy Commands';
  }, 2000);
});

// Finish and Exit
btnFinish.addEventListener('click', () => {
  window.close();
});

// Listen to Remote Logger streams
window.electronAPI.onInstallLog((log) => {
  addLogLine(log.msg, log.type);
});

window.electronAPI.onInstallProgress((percent) => {
  progressFill.style.width = `${percent}%`;
  progressPercentage.innerText = `${percent}%`;
  
  if (percent < 15) {
    progressStatus.innerText = 'Connecting SSH...';
  } else if (percent < 30) {
    progressStatus.innerText = 'Updating VPS packages...';
  } else if (percent < 50) {
    progressStatus.innerText = 'Installing daemon dependencies...';
  } else if (percent < 65) {
    progressStatus.innerText = 'Transferring remote daemon binary...';
  } else if (percent < 78) {
    progressStatus.innerText = 'Transferring remote cli binary...';
  } else if (percent < 85) {
    progressStatus.innerText = 'Writing remote configuration files...';
  } else if (percent < 90) {
    progressStatus.innerText = 'Launching remote kristatechd...';
  } else if (percent < 100) {
    progressStatus.innerText = 'Initializing and checking sync status...';
  } else {
    progressStatus.innerText = 'Completed!';
  }
});

// UI Helper transitions
function transitionToStep(stepNum) {
  // Hide all steps
  step1.classList.remove('active');
  step2.classList.remove('active');
  step3.classList.remove('active');
  step4.classList.remove('active');

  // Deactivate all indicators
  ind1.classList.remove('active');
  ind2.classList.remove('active');
  ind3.classList.remove('active');
  ind4.classList.remove('active');
  
  // Set active classes
  if (stepNum === 1) {
    step1.classList.add('active');
    ind1.classList.add('active');
  } else if (stepNum === 2) {
    step2.classList.add('active');
    ind1.classList.add('completed');
    ind2.classList.add('active');
  } else if (stepNum === 3) {
    step3.classList.add('active');
    ind1.classList.add('completed');
    ind2.classList.add('completed');
    ind3.classList.add('active');
  } else if (stepNum === 4) {
    step4.classList.add('active');
    ind1.classList.add('completed');
    ind2.classList.add('completed');
    ind3.classList.add('completed');
    ind4.classList.add('active');
  }
}

function addLogLine(text, type) {
  const line = document.createElement('div');
  line.className = `log-line ${type}`;
  line.innerText = text;
  terminalOutput.appendChild(line);
  // Auto scroll to bottom
  terminalOutput.scrollTop = terminalOutput.scrollHeight;
}
