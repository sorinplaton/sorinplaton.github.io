---
title: "Your own LLM for the VCF Operations AI Assistant: Ollama on a Mac mini"
date: 2026-10-27
description: "VCF Operations 9.1.1 can use any OpenAI-compatible endpoint as a VCF Private AI provider. Ollama plus a small Caddy gives it the HTTPS, FQDN and bearer token it insists on. The build on a Mac mini M4, tested the way VCF Ops calls it, and the three things that broke."
summary: "VCF Operations 9.1.1 lets its AI Assistant use any OpenAI-compatible endpoint you run yourself. Ollama on a Mac mini M4 behind a 30-line Caddy gives it the HTTPS, the FQDN and the bearer token it insists on. The full build, the provider wiring in VCF Ops, and the three things that broke: the /v1/v1 404, the 60-second gateway limit, and a 36k-token tool result."
tags: ["VCF 9.1.1", "VCF Operations", "AI Assistant", "Ollama", "Caddy", "Private AI", "Holodeck"]
categories: ["Field notes"]
showToc: true
tocOpen: false
params:
  seoDescription: "Run the VCF Operations 9.1.1 AI Assistant on your own LLM: Ollama on a Mac mini behind Caddy for HTTPS, FQDN and bearer token, plus the three things that broke."
---

VCF Operations 9.1.1 can send its AI Assistant to a **VCF Private AI** provider, which is any OpenAI-compatible endpoint you run yourself. Ollama speaks that API already, but it has no HTTPS, no FQDN and no authentication, and VCF Ops insists on all of them. A small Caddy in front of Ollama adds them. This post covers the build on a Mac mini M4, a test that calls it the way VCF Ops does, and the wiring into the AI Assistant, and the three failures on the way.

*October 2026 · Holodeck VCF 9.1.1 lab · Ollama 0.40 · Caddy 2.11.7*

## What VCF Operations expects

The provider form is short, but the client behind it is strict. It rejects a base URL with an IP address and always sends `Authorization: Bearer …`. It lists models with `GET /v1/models`, and every chat request carries the assistant's 25 tool definitions, so a model that answers in prose instead of returning a `tool_call` is useless to it.

![Requirements map: what VCF Operations expects and which part of the build meets each](/images/vcf-ops-llm/requirements.svg)

*Only the first two requirements need anything beyond Ollama.*

## The design

![Architecture: VCF Operations reaches Caddy on the Mac mini through the holorouter, then Ollama](/images/vcf-ops-llm/architecture.svg)

*Ollama stays on port 11434, and only Caddy is meant to be used from outside.*

## Step 1 · Ollama: listen, stay loaded, 16k context

Ollama has to listen on all interfaces, never unload the model (`OLLAMA_KEEP_ALIVE=-1`), and run with a context of at least 16k tokens, because the tool definitions alone fill 3 to 4k and Ollama's default is 4k.

On the Mac, Ollama runs as **Ollama.app**. "Expose Ollama to the network" in its settings gives `0.0.0.0`, but the app has no keep-alive setting. It does pass the GUI session's environment to its server, so a small login agent sets `OLLAMA_KEEP_ALIVE=-1` and restarts Ollama once if it started first. The 16k context comes from a Modelfile variant, so the other models on the Mac keep their memory footprint.

```zsh
# ~/bin/ollama-env.sh  (LaunchAgent com.sorin.ollama-env, RunAtLoad)
#!/bin/zsh
# Ollama.app has no setting for keep-alive, but passes the GUI session environment to its server.
# Run at login (LaunchAgent com.sorin.ollama-env): set OLLAMA_KEEP_ALIVE=-1 and, if the server
# already started without it (login-item race), restart Ollama once so it picks it up.
launchctl setenv OLLAMA_KEEP_ALIVE -1
for i in {1..90}; do P=$(pgrep -n -f "Ollama.app/Contents/Resources/ollama serve") && break; sleep 2; done
if [ -z "$P" ]; then echo "$(date) no ollama serve found"; exit 0; fi
if ps eww -p $P | grep -q "OLLAMA_KEEP_ALIVE=-1"; then echo "$(date) ollama serve $P already has OLLAMA_KEEP_ALIVE=-1"; exit 0; fi
echo "$(date) restarting Ollama to apply OLLAMA_KEEP_ALIVE=-1"
pkill -f "Ollama.app/Contents/MacOS/Ollama"; pkill -f "Ollama.app/Contents/Resources/ollama serve"; sleep 3; open -a Ollama
```

```dockerfile
# ~/ollama-modelfiles/qwen3-8b-16k.Modelfile   →  ollama create qwen3:8b-16k -f …
FROM qwen3:8b
PARAMETER num_ctx 16384
```

- `launchctl setenv` sets the variable in the launchd domain of the GUI session, which is where Ollama.app takes its environment from.
- `pgrep -n -f` returns the newest process whose full command line matches. `ps eww -p` prints that process with its environment, which is how the script sees whether the variable is already set.
- In the Modelfile, `FROM` names the base model and `PARAMETER num_ctx` sets the context size in tokens. The `ollama create` command in its first line is entered in a terminal on the Mac mini, and `-f` points at the Modelfile.

## Step 2 · Caddy: TLS and the bearer token

Ollama has no authentication, so Caddy does the check. A header matcher answers **401** unless the bearer token matches exactly, and the timeouts are long because a small model can take a while before the first token. The token is a random 32-character string, and Caddy strips it before passing the request on.

![Path of one request from VCF Operations through the holorouter and Caddy to Ollama](/images/vcf-ops-llm/caddy-path.svg)

*The hops of one request.*

| Hop | Address | Port | Role |
|---|---|---|---|
| VCF Operations | 10.1.1.30 · ops-a.site-a.vcf.lab | — | client, sends `Authorization: Bearer` on every call |
| holorouter | 10.1.1.1 lab side, masquerades onto 10.0.4.0/22 | — | lab DNS for llm-mac, no routes needed |
| Caddy | 10.0.4.45 · llm-mac.site-a.vcf.lab | 443/tcp | TLS, token check, reverse proxy, access log |
| Ollama | 127.0.0.1 (listens on 0.0.0.0, used only by Caddy) | 11434/tcp | OpenAI-compatible API, model |

### Install Caddy

Caddy is one binary from Homebrew. It runs as a **LaunchDaemon** rather than through `brew services`. A LaunchDaemon starts at boot, before anyone logs in, while `brew services` as a normal user makes a LaunchAgent that only runs while you are logged in. The daemon still runs as the normal user (`UserName` in the plist), because macOS lets any user bind ports below 1024 on all interfaces, so Caddy never needs root. The commands of this step are entered in a terminal on the Mac mini, with one exception noted under Get the logs.

```bash
brew install caddy jq
mkdir -p /opt/homebrew/etc/caddy /opt/homebrew/var/log/caddy
# put llm-mac.crt and llm-mac.key (made below) in /opt/homebrew/etc/caddy/
# put the Caddyfile (below) at /opt/homebrew/etc/Caddyfile
caddy validate --config /opt/homebrew/etc/Caddyfile
```

`caddy validate --config` checks the Caddyfile without starting Caddy. `jq` is installed for reading the access log (last section of this post).

```xml
<!-- /Library/LaunchDaemons/com.sorin.caddy.plist -->
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.sorin.caddy</string>
  <key>UserName</key><string><your macOS user></string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/caddy</string><string>run</string>
    <string>--config</string><string>/opt/homebrew/etc/Caddyfile</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/opt/homebrew/var/log/caddy/caddy.log</string>
  <key>StandardErrorPath</key><string>/opt/homebrew/var/log/caddy/caddy.log</string>
</dict></plist>
```
```bash
sudo chown root:wheel /Library/LaunchDaemons/com.sorin.caddy.plist
sudo launchctl bootstrap system /Library/LaunchDaemons/com.sorin.caddy.plist
sudo launchctl print system/com.sorin.caddy | grep -E 'state|pid'      # running
curl -s -o /dev/null -w '%{http_code}\n' --resolve llm-mac.site-a.vcf.lab:443:127.0.0.1 \
  --cacert /opt/homebrew/etc/caddy/llm-mac.crt https://llm-mac.site-a.vcf.lab/v1/models   # 401 = up and guarding

# after a Caddyfile change
caddy validate --config /opt/homebrew/etc/Caddyfile && sudo launchctl kickstart -k system/com.sorin.caddy
```

- `chown root:wheel`: launchd only loads a LaunchDaemon plist that belongs to root.
- `launchctl bootstrap system <plist>` loads the daemon into the system domain, `launchctl print` shows its state, and `launchctl kickstart -k` stops the running service and starts it again.
- `curl --resolve llm-mac.site-a.vcf.lab:443:127.0.0.1` sends the request for that name to the Mac itself, without DNS. `--cacert` trusts the self-signed certificate, and `-o /dev/null -w '%{http_code}\n'` prints only the HTTP status.

### The Caddyfile

```caddyfile
# OpenAI-compatible gateway in front of the local Ollama (VCF Operations "VCF Private AI" provider).
# Ollama has no auth of its own, so Caddy is the gate: a static bearer token, checked on every request.
{
	admin off
	auto_https disable_redirects
	default_sni llm-mac.site-a.vcf.lab
	servers {
		timeouts {
			read_body   5m
			read_header 30s
			idle        10m
		}
	}
}

https://llm-mac.site-a.vcf.lab:443 {
	# 10-year self-signed certificate (tls internal would rotate the leaf every 12 h)
	tls /opt/homebrew/etc/caddy/llm-mac.crt /opt/homebrew/etc/caddy/llm-mac.key

	@unauthorized not header Authorization "Bearer <TOKEN>"
	handle @unauthorized {
		header WWW-Authenticate "Bearer"
		respond `{"error":{"message":"invalid or missing bearer token","type":"invalid_request_error","code":"invalid_api_key"}}` 401
	}

	reverse_proxy 127.0.0.1:11434 {
		header_up Host 127.0.0.1:11434
		header_up -Authorization
		flush_interval -1
		transport http {
			dial_timeout            10s
			response_header_timeout 15m
			read_timeout            15m
			write_timeout           15m
		}
	}

	log {
		output file /opt/homebrew/var/log/caddy/access.log {
			roll_size 10MiB
			roll_keep 5
		}
		format json
	}
}
```

Caddy is a reverse proxy here. VCF Operations only ever talks to Caddy on 443, and Caddy talks to Ollama on 11434 over localhost. Reading the Caddyfile top to bottom:

- **Terminates TLS.** The `tls` line loads the certificate and key for the FQDN. Ollama only speaks plain HTTP, so Caddy decrypts the request and forwards it in the clear on the loopback interface.
- **Checks the token.** The `@unauthorized` matcher catches any request whose `Authorization` header is not exactly `Bearer <TOKEN>` and answers 401 with an OpenAI-style error body. That request never reaches Ollama. `header_up -Authorization` then removes the header before forwarding, so the token stops at Caddy.
- **Forwards to Ollama.** `reverse_proxy 127.0.0.1:11434` passes everything that got through. `header_up Host` rewrites the Host header so Ollama does not refuse an unknown host, and `flush_interval -1` streams the answer token by token instead of buffering it. The 15-minute transport timeouts mean Caddy never hangs up on a slow model. The cut in Step 6 is VCF Operations' own.
- **Logs every request.** The JSON access log records method, path, status, duration and bytes in. Every failure in this post (the `/v1/v1` 404, the 499 at 60 s, the 36k-token prompt) was found there.

The global block is housekeeping: `admin off` closes Caddy's management API, `auto_https disable_redirects` keeps it off port 80, and `default_sni` picks the certificate for a client that connects without SNI.

### Get the logs

The two log files are under your user, so no `sudo` is needed. The access log is the one named in the Caddyfile's `log` block, with one JSON line per request. Caddy's own messages (start-up, certificate loaded, config errors) go to `caddy.log`, the `StandardOutPath` in the LaunchDaemon plist.

These are entered in a terminal on the Mac mini, except the `scp` in the last line, which is entered on another machine where `mac` stands for the SSH name of the Mac mini:

```bash
tail -n 20 /opt/homebrew/var/log/caddy/access.log     # last 20 requests, raw JSON
tail -f    /opt/homebrew/var/log/caddy/access.log     # follow while you ask the assistant a question
tail -n 50 /opt/homebrew/var/log/caddy/caddy.log      # Caddy itself: started, cert loaded, errors
scp mac:/opt/homebrew/var/log/caddy/access.log .      # pull a copy to work on
```

One access-log line, trimmed to the fields that matter. `duration` is seconds, `bytes_read` is the prompt size, `remote_ip` is the holorouter because of the masquerade, and `python-httpx` is VCF Operations:

```json
{"ts":1761580001.4,"msg":"handled request",
 "request":{"remote_ip":"<holorouter>","method":"POST","host":"llm-mac.site-a.vcf.lab","uri":"/v1/chat/completions",
            "headers":{"User-Agent":["python-httpx/0.27.0"],"Authorization":["REDACTED"]}},
 "bytes_read":15711,"duration":55.512,"size":1830,"status":200}
```

`tls internal` is not used because Caddy's internal CA issues leaf certificates that live 12 hours. VCF Operations asks you to accept the certificate once, so the certificate must not change afterwards. A 10-year self-signed certificate for the FQDN, made once with `openssl`, stays the same:

```bash
openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -subj "/CN=llm-mac.site-a.vcf.lab" \
  -addext "subjectAltName=DNS:llm-mac.site-a.vcf.lab,IP:10.0.4.45" \
  -addext "extendedKeyUsage=serverAuth" \
  -keyout llm-mac.key -out llm-mac.crt
```

- `-x509` writes a self-signed certificate instead of a signing request, and `-newkey rsa:2048` creates the 2048-bit RSA key with it.
- `-nodes` leaves the key without a passphrase, so that Caddy can read it at start-up.
- `-days 3650` is the ten years, and `-subj` sets the subject without the interactive questions.
- The two `-addext` lines add the subject alternative names (the FQDN and the IP) and limit the certificate to server authentication.

## Step 3 · Names, not IPs

VCF Operations refuses IP-based URLs, so the Mac needs an A record in the DNS that VCF Operations uses, here the lab's DNS on the holorouter:

```text
llm-mac.site-a.vcf.lab      A   10.0.4.45
```

No routes were needed. The holorouter masquerades lab traffic onto the home network, so the Mac sees requests coming from the router and answers it directly.

## Step 4 · Test it the way VCF Operations will

A short script does what VCF Operations does: list the models with and without the token, then send a chat request with one tool and check that a `tool_call` comes back. The test machine sat on the same subnet and gateway as VCF Operations.

The script is `test-provider.sh`, with the bearer token in a file `.token` next to it:

```bash
#!/bin/bash
# Simulate VCF Operations against an OpenAI-compatible provider: list models, check auth, force a tool call.
# usage: test-provider.sh <fqdn> <ip> <model> [curl-extra...]   (token read from ./.token)
F=$1; IP=$2; M=$3; shift 3
T=$(cat "$(dirname "$0")/.token"); B="https://$F/v1"; R=(--resolve "$F:443:$IP")
echo "### $B   model $M"
printf 'GET /v1/models with token    -> '; curl -sk "${R[@]}" "$@" -o /tmp/m.json -w '%{http_code}' -H "Authorization: Bearer $T" $B/models
python3 -c "import json;print('  models:',', '.join(m['id'] for m in json.load(open('/tmp/m.json'))['data']))"
printf 'GET /v1/models without token -> '; curl -sk "${R[@]}" "$@" -o /dev/null -w '%{http_code}\n' $B/models
printf 'GET /v1/models wrong token   -> '; curl -sk "${R[@]}" "$@" -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer wrong" $B/models
cat > /tmp/req.json <<J
{"model":"$M","messages":[
 {"role":"system","content":"You are the VCF Operations assistant. Use the tools to answer."},
 {"role":"user","content":"What is the current CPU usage of the ESXi host esx-01a.site-a.vcf.lab?"}],
 "tools":[{"type":"function","function":{"name":"get_host_metrics","description":"Return current CPU, memory and storage metrics for one ESXi host","parameters":{"type":"object","properties":{"host":{"type":"string","description":"ESXi host FQDN"},"metric":{"type":"string","enum":["cpu","memory","storage"]}},"required":["host","metric"]}}}],
 "tool_choice":"auto","stream":false}
J
printf 'POST /v1/chat/completions    -> '
curl -sk "${R[@]}" "$@" -o /tmp/c.json -w '%{http_code}  %{time_total}s\n' -H "Authorization: Bearer $T" -H 'Content-Type: application/json' -d @/tmp/req.json $B/chat/completions
python3 - <<'P'
import json
c=json.load(open('/tmp/c.json')); m=c['choices'][0]['message']
print('  finish_reason:', c['choices'][0]['finish_reason'])
for t in m.get('tool_calls') or []: print('  tool_call:', t['function']['name'], t['function']['arguments'])
if not m.get('tool_calls'): print('  NO tool_call, content:', (m.get('content') or '')[:200])
u=c.get('usage',{}); print('  tokens: prompt', u.get('prompt_tokens'), 'completion', u.get('completion_tokens'))
P
```

It was run on the jump host, and again in the vCenter appliance shell (the machine on the VCF Operations subnet), there with `--noproxy '*'` added at the end:

```bash
./test-provider.sh llm-mac.site-a.vcf.lab 10.0.4.45 qwen3:8b-16k
```

- The three arguments are the FQDN, the IP address and the model. Anything after them is passed to `curl` as is.
- `--resolve "$F:443:$IP"` pins the name to the IP, so the test does not depend on the DNS record. `-k` skips the certificate verification, `-w '%{http_code}'` prints the HTTP status and `%{time_total}` the duration.
- In the request, `"tool_choice":"auto"` leaves the choice of calling the tool to the model, and `"stream":false` asks for the answer in one piece.

**Provider test · Mac mini**

```text
### https://llm-mac.site-a.vcf.lab/v1   model qwen3:8b-16k
GET /v1/models with token    -> 200  models: qwen3:8b-16k, qwen3:8b, hf.co/empero-ai/Qwythos-9B-v2-GGUF:Q4_K_M, gemma3:12b, phi4:latest, deepseek-r1:8b, llama3:latest, deepseek-r1:1.5b
GET /v1/models without token -> 401
GET /v1/models wrong token   -> 401
POST /v1/chat/completions    -> 200  16.867676s
  finish_reason: tool_calls
  tool_call: get_host_metrics {"host":"esx-01a.site-a.vcf.lab","metric":"cpu"}
  tokens: prompt 200 completion 318
```

The realistic case is 25 tool definitions in one request, as the AI Assistant sends them. The model chose the right tool with the right arguments:

| Model | Prompt | Time | Tool call |
|---|---|---|---|
| qwen3:8b-16k | 3,308 tokens | 45 s | `get_vm_rightsizing` memory, cluster-wld01-01a, last_7d |

45 seconds is slow because qwen3:8b thinks before it answers (504 completion tokens for one tool call). For an assistant that runs a few tool calls per question, the time per call is what to watch.

## Step 5 · Connect the provider in VCF Operations

In VCF Operations 9.1.1 the provider settings live in an extension of their own, and a fresh appliance needs several prerequisites first:

1. **Install the Advanced Configuration extension** (Extensions → Extensions Management → Install). In the lab it was only *Available*, and the install itself takes seconds.
2. **Install Log Management 9.1.1 or later** (VCF Operations for Logs). The "Configure your LLM" page will not enable its services without it. In the lab that was a Build → Lifecycle → VCF Management → Add Component job of 1 h 22 min, and it added a fourth worker to the VCF services runtime.
3. **Enable Services**, then connect the provider under LLM Providers and pick the model under Models.

![Extensions Management with Advanced Configuration shown as Available](/images/vcf-ops-llm/o1-extensions.webp)

*Extensions → **Extensions Management**: Advanced Configuration starts out **Available**, still to be installed.*

![VMware Intelligent Assist page listing its prerequisites, none of them met yet](/images/vcf-ops-llm/o2-intelligent-assist.webp)

*Extensions → **VMware Intelligent Assist** lists what it needs: Advanced Configuration activated and a model configured there.*

![Configure your LLM page asking for Log Management 9.1.1 or later](/images/vcf-ops-llm/o3-configure-llm.webp)

*After Advanced Configuration is installed, **Configure your LLM** asks for **Log Management 9.1.1+** before **Enable Services** becomes available.*

> **VCF Operations** · Extensions → Advanced Configuration → **LLM Providers** → Add Provider → Provider **VCF Private AI**. API Endpoint `https://llm-mac.site-a.vcf.lab` (**no `/v1`**), API Key = the bearer token → Connect → check the thumbprint and Accept.

![Connect Provider dialog with VCF Private AI, the endpoint and a masked API key](/images/vcf-ops-llm/o4-connect-provider.webp)

*The **VCF Private AI** form has two fields. The note talks about Private AI Services (PAIS), but any OpenAI-compatible endpoint behind HTTPS and a token passes.*

The endpoint has to be entered without `/v1`. The first attempt used `https://llm-mac.site-a.vcf.lab/v1` and VCF Operations answered "The provider endpoint is unreachable or returned an unexpected error". The Caddy access log showed the cause: VCF Operations appends `/v1/models` itself, so it asked for `/v1/v1/models` and got a 404.

![Review and Accept Certificate dialog showing the SHA-256 thumbprint of the self-signed certificate](/images/vcf-ops-llm/o5-certificate.webp)

*The self-signed certificate is shown once. Compare the thumbprint with `openssl x509 -in llm-mac.crt -noout -fingerprint -sha256` before you accept it.*

![LLM Providers list: VCF Private AI, Health Healthy](/images/vcf-ops-llm/o6-provider-healthy.webp)

*Connected and **Healthy**. VCF Operations allows **one provider per type**, so once VCF Private AI is used it disappears from the drop-down. To use a second endpoint, edit this provider.*

The **Models** tab then lists everything the endpoint's `/v1/models` returns. The list is read when the provider is saved, so after adding a model to Ollama, edit the provider (re-enter the key, Connect) to see it.

![Models tab with qwen3:4b-instruct-16k selected and the models listed from the Mac](/images/vcf-ops-llm/o7-model-selected.webp)

*The selected model is global, and every VCF Operations agent that needs an LLM uses it.*

## Step 6 · Ask it something, and fix what breaks

The first choice was `qwen3:8b-16k`, the model that passed the 25-tool test. In the assistant every question ended the same way:

![VMware Intelligent Assist: question List my vCenters, answer Error: LLM gateway returned status 504](/images/vcf-ops-llm/o8-error-504.webp)

***LLM gateway returned status 504**. The 504 comes from VCF Operations' own gateway. Caddy's timeouts are 15 minutes.*

Caddy's access log showed why. One question is several model calls (pick a tool, read the result, maybe pick another, write the answer), each with a 13 to 19 KB prompt, and VCF Operations hangs up on any call after **exactly 60 seconds**:

```text
POST /v1/chat/completions  200  dur=55.5s  in=15711   python-httpx
POST /v1/chat/completions  499  dur=60.0s  in=18835   python-httpx   ← client gave up
POST /v1/chat/completions  200  dur=48.2s  in=15729   python-httpx
POST /v1/chat/completions  499  dur=60.0s  in=16484   python-httpx
```

qwen3:8b on a 16 GB Mac needed 37 to 55 s per call, mostly prompt processing plus its thinking, and the later calls in a chain went over. The fix was a smaller model that does not think, `qwen3:4b-instruct` with the same 16k context. Both commands are entered in a terminal on the Mac mini:

```bash
curl http://localhost:11434/api/pull   -d '{"model":"qwen3:4b-instruct"}'
curl http://localhost:11434/api/create -d '{"model":"qwen3:4b-instruct-16k","from":"qwen3:4b-instruct","parameters":{"num_ctx":16384}}'
```

`/api/pull` downloads the model. `/api/create` builds the variant `qwen3:4b-instruct-16k` from it with `num_ctx` set to 16384, the same thing the Modelfile does in Step 1.

| Model on the Mac | Per call in the assistant | Result |
|---|---|---|
| qwen3:8b-16k (thinking) | 37–60 s, some cut at 60 s | **504** |
| qwen3:4b-instruct-16k | 5–20 s (1.4 s on a repeated prefix) | **answers with live data** |

![VMware Intelligent Assist answer listing the four management hosts, none critical](/images/vcf-ops-llm/o9-assistant-answer.webp)

*"Show me hosts with critical issues", answered by a 4B model on the Mac mini with live data from the lab: four management hosts, all connected, none critical.*

One more limit showed up on a broader question ("Summarize VCF Management Services issues on vsp-01a"). The tool result VCF Operations sent back was 117 KB, about **36k tokens**. Ollama refused it against the 16k context (`request (36235 tokens) exceeds the available context size`) and the assistant showed a 502. A bigger context would not help a small box here, because processing 36k tokens takes longer than the 60-second limit. Narrow questions about hosts, alerts and VMs work, while sweeping summaries need a bigger GPU.

## What to watch for

| Symptom | What it is | Fix |
|---|---|---|
| prompt silently truncated | **The 4k default context.** 25 tools are 3–4k tokens before the question. | Use a 16k variant (or `OLLAMA_CONTEXT_LENGTH`) and pick that model in VCF Operations, not the plain one. |
| certificate changed since you accepted it | **`tls internal` rotates every 12 h.** | Use one long-lived self-signed certificate for the FQDN instead. |
| `OLLAMA_KEEP_ALIVE` not set on the server | **Ollama.app ignores your shell.** | Set it in the GUI launchd domain (`launchctl setenv` at login) and restart the app. From SSH that needs `sudo launchctl asuser <uid>`. |
| `curl: 000` after 30 s | **Testing from a vCenter shell.** The appliance routes curl through a local proxy (`https_proxy=localhost:1082`). | Add `--noproxy '*'`. The path itself is fine. |
| Install Log Management (version 9.1.1 or later required) | **The provider page has prerequisites.** LLM Providers live in the Advanced Configuration extension, and its services need VCF Operations for Logs. | Plan that deployment before the model work. |
| LLM gateway returned status 504 | **VCF Operations waits 60 s per call.** | Each model call must finish in 60 seconds. Thinking models on small hardware miss it, while a 4B instruct model answers in 5–20 s. |
| The provider endpoint is unreachable or returned an unexpected error | **The endpoint is the base URL.** VCF Operations adds `/v1` itself. | Enter `https://host`, not `https://host/v1`. Otherwise the access log shows `/v1/v1/models 404`. |
| no second VCF Private AI in the drop-down | **One VCF Private AI provider.** Each provider type can be added once. | To point VCF Operations at another endpoint, edit the existing provider. |
| LLM gateway returned status 502 | **Big tool results overflow 16k.** Some tools return 100+ KB, and Ollama refuses a prompt larger than the context. | Keep questions specific on small models. |

## Takeaways

- Ollama already speaks the OpenAI API. What VCF Operations asks for on top is TLS, a name and a token, and Caddy adds them in about 30 lines.
- The context has to be sized for the 25 tool definitions, which come with every request.
- A small machine works as long as each call is fast. The 60-second limit per call matters more than model size, and a 4B instruct model answers the assistant's questions where a thinking 8B model times out.
- Every failure in this build (the `/v1/v1` 404, the 60-second cut, the 36k-token prompt) was obvious in Caddy's access log and Ollama's server log, and invisible in the VCF Operations UI.

### How to read the gateway log

The log is where Step 2 put it. On the Mac mini, one `jq` line turns the stream into the one-line-per-call view used in Step 6:

```bash
tail -f /opt/homebrew/var/log/caddy/access.log | jq -r '[
  (.ts|floor|todate), .request.method, .request.uri, .status,
  "dur=" + ((.duration*10|round)/10|tostring) + "s",
  "in=" + (.bytes_read|tostring),
  (.request.headers["User-Agent"][0] // "-")
] | join("  ")'
```

`jq -r` prints plain text instead of JSON strings, and `// "-"` puts a dash where a request has no User-Agent.

```text
# what each pattern means
401  any URI                     wrong or missing token; check the API key in the provider
404  /v1/v1/models               endpoint entered with /v1; VCF Operations adds it itself
200  dur=55s in=15711            a call that made it, but close to the 60 s limit
499  dur=60.0s                   VCF Operations hung up at 60 s (499 = client went away); shows as 504 in the UI
502  /v1/chat/completions        Ollama refused the request; the reason is in Ollama's log (prompt over the context)
200  dur=1.4s                    repeated prompt prefix, served from the KV cache
```

The other log to read is Ollama's own, `~/.ollama/logs/server.log`. It names the loaded model and its context, and prints the `exceeds the available context size` line behind a 502.

---

*Lab: Mac mini M4 16 GB (Ollama.app 0.40.11, qwen3:4b-instruct-16k in the assistant), Caddy 2.11.7, VCF Operations 9.1.1 in a Holodeck lab. The real token never appears in this post.*
