# Sets manual Apple Distribution signing on the NeuroBridgeApp target's Release config.
# Used by the TestFlight job in .github/workflows/ios.yml. Passing signing settings on the
# xcodebuild command line would also apply them to CocoaPods targets, which can't take a
# provisioning profile, so they're written into the app target only.
#
# Usage (from NeuroBridgeApp/): bundle exec ruby ios/scripts/configure_signing.rb TEAM_ID "Profile Name"

require 'xcodeproj'

team_id, profile_name = ARGV
abort 'usage: configure_signing.rb TEAM_ID PROFILE_NAME' if team_id.to_s.empty? || profile_name.to_s.empty?

project_path = File.expand_path('../NeuroBridgeApp.xcodeproj', __dir__)
project = Xcodeproj::Project.open(project_path)
target = project.targets.find { |t| t.name == 'NeuroBridgeApp' }
abort 'NeuroBridgeApp target not found' unless target

target.build_configurations.each do |config|
  next unless config.name == 'Release'

  settings = config.build_settings
  settings['CODE_SIGN_STYLE'] = 'Manual'
  settings['DEVELOPMENT_TEAM'] = team_id
  settings['CODE_SIGN_IDENTITY'] = 'Apple Distribution'
  settings['CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = 'Apple Distribution'
  settings['PROVISIONING_PROFILE_SPECIFIER'] = profile_name
end

project.save
puts "Release signing set: team #{team_id}, profile \"#{profile_name}\""
