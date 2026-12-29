# ![ThriftyRelay](../../assets/brand/bengal/banner.png)

ThriftyRelayは、ChatGPTから手元のPCを操作するためのローカルMCPサーバーです。
ファイルの読み書き、コマンドの実行、Codexへの開発依頼ができます。
CodexはChatGPTプランの利用枠を使うため、別途API料金はかかりません。

[English](../../README.md) | [ドキュメント](#ドキュメント) | [更新履歴](changelog.md)

ThriftyRelayはRoseuが保守する非公式プロジェクトです。
OpenAIとの提携関係はありません。

<a id="how-it-works"></a>
## 仕組み

ChatGPTはOpenAIのトンネルを通じて、PC上の`tunnel-client`に接続します。
ThriftyRelayは依頼ごとに実行可否を判定します。
Codexへの依頼では5時間枠と週間枠を確認し、デフォルトではどちらかの残量がしきい値以下になると承認を求めます。
同じIDで同じ内容を再送すると、元のタスクを返します。

ほかのMCPクライアントからは、[ローカルHTTPブリッジ](http-bridge.md)を使ってStreamable HTTPで接続できます。

## 必要なもの

- Node.js 22以降、npm、Git
- ChatGPTアカウントでのCodex CLIサインイン
- OpenAIのトンネルID、そのトンネル用APIキー、`tunnel-client`の実行ファイル
- LinuxではSecret Serviceに接続できる`secret-tool`と`ss`
- macOSではログインキーチェーンと`lsof`

[セットアップガイド](setup.md)に入手先と[OS別の動作確認状況](setup.md#platform-status)をまとめています。

## クイックスタート

<a id="install"></a>
### インストール

~~~sh
git clone https://github.com/Roseu7/Thrifty-Relay.git
cd Thrifty-Relay
npm ci
npm install -g .
~~~

`npm install -g .`は`thriftyrelay`コマンドをこのクローンにリンクするので、クローンは移動しないでください。

Codexの作業ディレクトリに移動してからセットアップを実行してください。

### Windows

~~~powershell
thriftyrelay setup
~~~

Windowsで導入済みの場合、setupは実行中のタスクを停止して置き換える場合があります。
再実行する前に、[運用ガイド](operations.md#update-and-restart-cautions)の手順で実行中の作業を確認してください。

### LinuxとmacOS

~~~sh
thriftyrelay setup
thriftyrelay start
~~~

`setup`で設定を保存し、`start`でバックグラウンド起動します。
停止には`thriftyrelay stop`を使います。

<a id="connect-chatgpt"></a>
### ChatGPTへの接続

ThriftyRelayを動かしたまま、ChatGPTのWeb版で追加します。

1. [ChatGPTのPlugins](https://chatgpt.com/plugins)を開き、プラスボタンから**Add custom MCP server**を選びます。
2. 名前を`ThriftyRelay`にします。
3. **Connection**を**Tunnel**にして使用するトンネルを指定し、**No authentication**を選びます。
4. リスク警告を確認して**Create as a plugin**を選び、プラグインをインストールします。

各手順の詳細、プランとワークスペースの権限、トンネルが表示されないときの確認点は[セットアップ](setup.md#chatgpt-connection)にあります。

## 動作確認

新しい会話でプロンプト欄に`@`を入力して`ThriftyRelay`を選び、`health`の呼び出しを頼みます。

| 応答 | 意味と次の操作 |
| --- | --- |
| `ThriftyRelay <version>: OK`で始まる | ChatGPTからサーバーに接続できています。 |
| `codex=target-configured` | Codexの作業ディレクトリを設定済みです。 |
| `codex=disabled` | setupでCodexの作業ディレクトリを設定してください。 |
| `source=changed-restart-required` | 起動後にソースが変わっています。依頼の前に[再起動の手順](operations.md#update-and-restart-cautions)に従ってください。 |

> [!WARNING]
> [受付ポリシー](admission.md)が未登録の場合、CodexはThriftyRelayの実行アカウントの権限で`danger-full-access`を使います。
> 作業ディレクトリと書き込み範囲の指定は依頼の受付を制御します。
> ファイルへのアクセスを制御するのはCodexのサンドボックスです。

Codexの動作確認には「作業ディレクトリのファイルを一覧にして、何のプロジェクトか説明して」と依頼します。
書き込みの結果が不明な場合は、再送せず[復旧手順](recovery.md)に従ってください。

## ドキュメント

| 目的 | ガイド |
| --- | --- |
| 導入と接続 | [セットアップ](setup.md) |
| Streamable HTTPでの接続 | [HTTPブリッジ](http-bridge.md) |
| 起動、停止、更新、アンインストール | [運用](operations.md) |
| モデルと利用枠の動作を選ぶ | [設定](settings.md) |
| Codexへ依頼して結果を確認する | [委任](orchestration.md) |
| グローバルなSkillを使う | [Skill](skills.md) |
| アクセス権と書き込み範囲を設定する | [受付](admission.md) |
| 結果不明の実行を調べる | [復旧](recovery.md) |
| 文書で使う用語を確かめる | [用語](architecture.md#terms) |
| 実装を理解して開発する | [アーキテクチャ](architecture.md)、[セットアップの設計記録](setup-doctor-design.md)、[貢献ガイド](contributing.md) |
| 脆弱性を非公開で報告する | [セキュリティポリシー](security.md) |

## ライセンス

ThriftyRelayは[MIT License](../../LICENSE)で公開しています。
依存パッケージのライセンスは[第三者ライセンス](third-party-notices.md)にあります。
