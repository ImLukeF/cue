Pod::Spec.new do |s|
  s.name = 'T3ShareBridge'
  s.version = '1.0.0'
  s.summary = 'App Group target, Keychain credential, and Siri/Share suggestion bridge for the Cue iOS Share Extension.'
  s.author = 'T3 Tools'
  s.homepage = 'https://t3tools.com'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'Intents', 'Security'
end
