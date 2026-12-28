[English](../../CHANGELOG.md) | 日本語

# 更新履歴

主な変更は[Keep a Changelog 1.1.0](https://keepachangelog.com/ja/1.1.0/)の分類で記載します。
リリースはセマンティックバージョニングに従います。
1.0.0より前は、マイナーリリースでもMCPツールの入出力、設定キー、環境変数、CLIコマンドを旧形式を残さずに変更することがあります。
その場合はChangedかRemovedに記載します。
OSごとの確認状況は[既知の制限](security.md#既知の制限)にあります。

## Unreleased

### Changed

- ローカル操作をMCP本体に移し、Desktop Commanderの別プロセスを廃止しました。公開ツール10個の名前は維持しています。[運用上の制限](operations.md#local-operations)も確認してください。
- テキスト末尾の改行を最終行の一部として数えます。検索では、上限を超える閲覧可能な結果があるときだけ、打ち切りを表示します。
- `call`からDesktop Commander固有の`set_config_value`、`get_usage_stats`、`get_recent_tool_calls`、`give_feedback_to_desktop_commander`を削除しました。
- `baseModel`の既定値を`gpt-6.1-terra/xhigh`に、`upperModel`の既定値を`gpt-6.3-astra/medium`に変更しました。保存済みの設定がある項目では、その値を引き続き使います。

## 0.4.2 - 2026-11-19

### 追加

- ローカルHTTPブリッジを追加しました。Codexの作業ディレクトリに個別のプロジェクトを指定でき、省略もできるようになりました。

### 修正

- ファイルアクセスの判定、再帰検索、複数ファイルのパッチ失敗時の復元処理を修正しました。
- 実行ガードの復旧、ロック解放後のプロジェクト切り替え、長い本文やマルチバイト文字を含む承認詳細の表示を修正しました。
- Windowsでは待ち受けの停止を確認できなければ再起動を中断します。doctorが案内するNode.jsの最低バージョンを22にそろえました。

## 0.4.1 - 2026-10-27

### Added

- `baseModel`と`upperModel`の選択肢に`gpt-6.1-terra`（`medium`、`high`、`xhigh`、`max`）を追加しました。デフォルトは変わりません。

## 0.4.0 - 2026-10-27

最初の公開リリースです。
