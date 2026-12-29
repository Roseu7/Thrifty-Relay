[English](../en/http-bridge.md) | 日本語

# HTTPブリッジ

Streamable HTTPとBearer認証に対応したMCPクライアントから、同じPC上のThriftyRelayに接続できます。
ブリッジは[セットアップ](setup.md)で設定した作業ディレクトリとタスクストアを使います。
初回のセットアップにはOpenAIのトンネル情報が必要です。
設定後は、トンネルを停止したままブリッジを使えます。

## 起動

パスワードマネージャーなどで、ブリッジ専用のトークンをランダムな英数字32文字以上で生成して保存します。
ブリッジに接続できる人は、このトークンでファイルの変更やコマンドの実行を依頼できます。
トンネル用APIキーは使い回さないでください。

リポジトリのルートで、使用するシェルに合わせて次のコマンドを実行します。
入力を求められたらトークンを貼り付けます。

**PowerShell 7.1以降**

~~~powershell
try {
  $env:THRIFTYRELAY_BRIDGE_TOKEN = Read-Host 'Bridge token' -MaskInput
  node scripts/http-bridge.mjs
} finally {
  $env:THRIFTYRELAY_BRIDGE_TOKEN = $null
}
~~~

**Bash**

zshを使っている場合は、先に`bash`を実行してください。

~~~bash
(
  read -rs -p 'Bridge token: ' THRIFTYRELAY_BRIDGE_TOKEN
  echo
  export THRIFTYRELAY_BRIDGE_TOKEN
  exec node scripts/http-bridge.mjs
)
~~~

`BRIDGE_LISTENING http://127.0.0.1:8791/mcp`と表示されたら、ターミナルを開いたままにします。
ポートを変更する場合は、起動前に環境変数`THRIFTYRELAY_BRIDGE_PORT`を設定します。
停止するにはCtrl+Cを押します。

## クライアントの接続

| 設定 | 値 |
| --- | --- |
| 接続方式 | Streamable HTTP |
| URL | 起動時に表示されたURL。デフォルトは`http://127.0.0.1:8791/mcp` |
| 認証 | Bearerトークン欄に起動時と同じ値を入力。ヘッダーを直接指定する場合は`Authorization: Bearer <トークン>` |

ツール一覧に`health`、`remote_task`、`remote_inspect`が表示されます。
`health`を呼び出し、応答が`ThriftyRelay <version>: OK`で始まることを確認します。
ブリッジが受け付けるのは`POST /mcp`だけです。
ブラウザからの直接接続など、`Origin`ヘッダーが付いたリクエストは拒否します。

別の端末から接続する場合は、[外部公開時の注意点](security.md#http-bridge)を確認してください。
クライアントには外部のHTTPS URLを指定し、ブリッジまで`Authorization`ヘッダーを転送します。
たとえば、Cloudflare Tunnelでローカルのブリッジに転送し、Cloudflare Accessで接続を制限できます。
この場合、ブリッジのBearer認証とは別に、クライアントか中継用のWorkerで[Accessの認証](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)を行います。

## タスクの実行と結果の確認

1. `remote_task`で`execution`を省略すると、タスクを非同期で実行します。
2. 返されたタスクIDを`remote_inspect`の`task_id`に指定します。
   1回の呼び出しで最大30秒待ちます。
   すぐに状態を確認するには`wait_ms: 0`を指定します。
3. 実行中なら、同じIDでもう一度`remote_inspect`を呼び出します。
   待ち時間が過ぎてもタスクは続きます。

個々のステップの出力を取得するには、`remote_inspect`に`task_id`と`step_index`を渡します。
最初のステップは`step_index: 0`です。

### 承認が必要な場合

ブリッジからは承認カードや設定変更のツールを呼び出せません。
`APPROVAL_REQUIRED`が返ったら、同じタスクストアを共有する[承認カード](admission.md#approval-cards)対応のクライアントに切り替えます。
元のタスクIDを`open_approval`に渡し、依頼から10分以内に承認または拒否を選びます。

承認後は、そのクライアントで`remote_inspect`を呼び出してください。
ブリッジ側では実行中でも`interrupted`や`unknown`と表示されることがあるため、依頼を再送しないでください。

### 書き込みの結果が分からない場合

`BRIDGE_CHILD_TIMEOUT`や接続切れで結果が分からない場合は、依頼を再送しないでください。
タスクIDがあれば`remote_inspect`で、なければ対象のファイルなどを直接確認します。
実行ロックやスコープ付きリースが残っている場合は[復旧手順](recovery.md)に従ってください。
