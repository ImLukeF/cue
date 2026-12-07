cask "cue" do
  arch arm: "arm64"

  version "0.2.2"
  sha256 "353981dfdb757f320bedf825f9a3635cd57904987038ec6e3874ce1bfe39fd42"

  url "https://github.com/ImLukeF/cue/releases/download/core-v#{version}/Cue-#{version}-#{arch}.dmg",
      verified: "github.com/ImLukeF/cue/"
  name "Cue"
  desc "Mission control for coding agents, background bots, tasks, and local deploys"
  homepage "https://cue.heyparley.app/"

  livecheck do
    url :url
    regex(/^core-v?(\d+(?:\.\d+)+)$/i)
    strategy :github_latest
  end

  auto_updates true
  depends_on arch: :arm64
  depends_on macos: ">= :sonoma"

  app "Cue.app"

  zap trash: [
    "~/.cue",
    "~/Library/Application Support/Cue",
    "~/Library/Caches/com.imluke.cue",
    "~/Library/Logs/Cue",
    "~/Library/Preferences/com.imluke.cue.plist",
    "~/Library/Saved Application State/com.imluke.cue.savedState",
  ]
end
