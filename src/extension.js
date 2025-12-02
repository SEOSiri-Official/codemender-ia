const vscode = require('vscode');
const marked = require('marked');
const fs = require('fs');
const https = require('https'); // Native node module for requests

let currentContext = "General Code";

function activate(context) {

    // 1. CONTEXT SWITCHER
    let contextCmd = vscode.commands.registerCommand('codemender.connectCMS', async function () {
        const choice = await vscode.window.showQuickPick(
            ['General Code', 'Cloud Native (Microservices)', 'AWS Lambda / Serverless', 'Kubernetes Config', 'WordPress', 'Shopify'], 
            { placeHolder: 'Select Development Context' }
        );
        if (choice) {
            currentContext = choice;
            vscode.window.showInformationMessage(`CodeMender: Context set to ${choice}. Analysis will focus on this architecture.`);
        }
    });

    // 2. UNIVERSAL ANALYZE COMMAND
    let analyzeCmd = vscode.commands.registerCommand('codemender.analyze', async function () {
        const editor = vscode.window.activeTextEditor;
        if (!editor) { vscode.window.showErrorMessage("Open a file to analyze."); return; }

        const text = editor.document.getText(editor.selection) || editor.document.getText();
        if (!text.trim()) { vscode.window.showErrorMessage("Selection is empty."); return; }

        // Get Config
        const config = vscode.workspace.getConfiguration('codemender');
        const provider = config.get('provider');
        const apiKey = config.get('apiKey');
        const model = config.get('modelName');
        const baseUrl = config.get('baseUrl');

        if (!apiKey && provider !== 'Custom/Local') { 
            vscode.window.showErrorMessage(`Please set your ${provider} API Key in settings.`); 
            return; 
        }

        // Loading UI
        const panel = vscode.window.createWebviewPanel('codemender', 'CodeMender Intelligence', vscode.ViewColumn.Beside, { enableScripts: true });
        panel.webview.html = getLoadingHtml(provider);

        try {
            const promptText = generateSystemPrompt(text, currentContext);
            let resultText = "";

            // --- ROUTING LOGIC ---
            if (provider === 'Gemini') {
                resultText = await callGemini(apiKey, model, promptText);
            } else if (provider === 'OpenAI' || provider === 'Custom/Local') {
                resultText = await callOpenAICompatible(apiKey, model, promptText, baseUrl);
            } else if (provider === 'Anthropic') {
                resultText = await callAnthropic(apiKey, model, promptText);
            }

            panel.webview.html = getReportHtml(resultText);
            
            // Handle Export
            panel.webview.onDidReceiveMessage(async message => {
                if (message.command === 'export') {
                    const uri = await vscode.window.showSaveDialog({ filters: {'HTML': ['html']} });
                    if (uri) fs.writeFileSync(uri.fsPath, getReportHtml(resultText, true));
                }
            });

        } catch (error) {
            panel.webview.html = `<h3>Error Connecting to ${provider}</h3><p>${error.message}</p><p>Check your API Key and Internet Connection.</p>`;
        }
    });

    context.subscriptions.push(analyzeCmd, contextCmd);
}

// --- PROMPT ENGINEERING ---
function generateSystemPrompt(code, context) {
    return `
    ACT AS: Principal Cloud Architect & Security Engineer.
    CONTEXT: ${context}.
    
    Analyze the following code block. Focus on Logic Errors, Array/Object Complexity, and CLOUD NATIVE READINESS (Statelessness, Environment Variables, Scalability).

    CODE TO ANALYZE:
    \`\`\`
    ${code}
    \`\`\`

    OUTPUT FORMAT (Strict Markdown):
    
    # ☁️ Cloud Native & Logic Audit
    *   **Architecture Score:** [0-100]
    *   **Cloud Readiness:** [Ready / Needs Refactoring / Monolithic]
    *   **Critical Flaw:** [One sentence summary]

    # 🚨 Logic & Array Diagnosis
    [Detail specific logic errors, loop inefficiencies, or memory leaks]

    # ✅ Optimized Code (Production Ready)
    \`\`\`
    [Insert Fixed Code Here]
    \`\`\`

    # 📉 Technical Debt & Cost
    *   **Big O Notation:** [e.g. O(n)]
    *   **Cloud Cost Impact:** [Analysis of CPU/RAM usage]
    *   **Security Risks:** [SQLi, XSS, or Hardcoded Secrets?]

    # 🔮 Forward Thinking
    *   **Microservice Candidate?** [Yes/No - Explain why]
    *   **Scalability Path:** [How to scale this to 1M requests]
    `;
}

// --- API HANDLERS ---

// 1. Google Gemini API
async function callGemini(key, model, prompt) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    const body = { contents: [{ parts: [{ text: prompt }] }] };
    const data = await postRequest(url, body);
    return data.candidates[0].content.parts[0].text;
}

// 2. OpenAI / Local (Ollama/LM Studio) / DeepSeek
async function callOpenAICompatible(key, model, prompt, customUrl) {
    const url = customUrl ? `${customUrl}/chat/completions` : 'https://api.openai.com/v1/chat/completions';
    const body = {
        model: model,
        messages: [{ role: "system", content: "You are a code architect." }, { role: "user", content: prompt }],
        temperature: 0.3
    };
    const headers = { "Authorization": `Bearer ${key}` };
    const data = await postRequest(url, body, headers);
    return data.choices[0].message.content;
}

// 3. Anthropic Claude
async function callAnthropic(key, model, prompt) {
    const url = 'https://api.anthropic.com/v1/messages';
    const body = {
        model: model,
        max_tokens: 4096,
        messages: [{ role: "user", content: prompt }]
    };
    const headers = { "x-api-key": key, "anthropic-version": "2023-06-01" };
    const data = await postRequest(url, body, headers);
    return data.content[0].text;
}

// Generic Helper for Node.js HTTPS Requests
function postRequest(url, body, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
        const parsedUrl = new URL(url);
        const options = {
            hostname: parsedUrl.hostname,
            path: parsedUrl.pathname + parsedUrl.search,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...extraHeaders }
        };

        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    if (res.statusCode >= 400) reject(new Error(json.error?.message || JSON.stringify(json)));
                    else resolve(json);
                } catch (e) { reject(e); }
            });
        });

        req.on('error', (e) => reject(e));
        req.write(JSON.stringify(body));
        req.end();
    });
}

// UI Helpers
function getLoadingHtml(provider) {
    return `<body style="background:#0f172a;color:white;font-family:sans-serif;display:flex;justify-content:center;align-items:center;height:100vh;flex-direction:column;">
        <h2 style="color:#3b82f6;">CodeMender IA ☁️</h2><p>Consulting ${provider}...</p></body>`;
}

function getReportHtml(markdown, isExport=false) {
    const htmlContent = marked.parse(markdown);
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><style>body{background-color:#0d1117;color:#c9d1d9;font-family:'Segoe UI',sans-serif;padding:40px;max-width:900px;margin:0 auto;line-height:1.6}h1{color:#58a6ff;border-bottom:1px solid #30363d}h2{color:#7ee787;margin-top:30px}pre{background:#161b22;padding:15px;border-radius:6px;overflow-x:auto}code{font-family:'Courier New',monospace;color:#a5d6ff}button{position:fixed;bottom:20px;right:20px;padding:10px 20px;background:#238636;color:white;border:none;border-radius:6px;cursor:pointer}</style></head><body>${htmlContent}${!isExport ? '<button onclick="acquireVsCodeApi().postMessage({command:\'export\'})">Download Report</button>' : ''}</body></html>`;
}

function deactivate() {}
module.exports = { activate, deactivate };