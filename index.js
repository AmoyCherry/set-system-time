module.exports = function (app) {
  const logError =
    app.error ||
    (err => {
      console.error(err)
    })
  const debug =
    app.debug ||
    (msg => {
      console.log(msg)
    })

  var plugin = {
    unsubscribes: []
  }

  plugin.id = 'set-system-time'
  plugin.name = 'Set System Time'
  plugin.description =
    'Plugin that sets the system date & time from navigation.datetime delta messages'

  plugin.schema = () => ({
    title: 'Set System Time with sudo',
    type: 'object',
    properties: {
      interval: {
        type: 'number',
        title: 'Interval between updates in seconds (0 is once upon plugin start when datetime received)',
        default: 0
      },
      sudo: {
        type: 'boolean',
        title: 'Fall back to sudo if setting time directly fails',
        default: true
      },
      preferNetworkTime: {
        type: 'boolean',
        title: 'Set system time only if no other source is available (only chrony detected)',
        default: true
      }
    }
  })

  const SUDO_NOT_AVAILABLE = 'SUDO_NOT_AVAILABLE'

  let count = 0
  let lastMessage = ''
  plugin.statusMessage = function () {
    return `${lastMessage} ${count > 0 ? '- system time set ' + count + ' times' : ''}`
  }

  plugin.start = function (options) {
    let stream = app.streambundle.getSelfStream('navigation.datetime')
    if (options && options.interval > 0) {
      stream = stream.debounceImmediate(options.interval * 1000)
    } else {
      stream = stream.take(1)
    }
    plugin.unsubscribes.push(
      stream.onValue(function (datetime) {
        if (process.platform == 'win32') {
          console.error("Set-system-time supports only linux-like os's")
          return
        }
        if (plugin.useNetworkTime(options)) {
          return
        }

        const sudoFallbackEnabled = typeof options.sudo === 'undefined' || options.sudo
        const setDate = `date --iso-8601 -u -s "${datetime}"`

        let directStderr = ''
        const directChild = require('child_process').spawn('sh', ['-c', setDate])
        directChild.stderr.on('data', data => {
          directStderr += data.toString()
        })
        directChild.on('close', directCode => {
          if (directCode === 0) {
            count++
            lastMessage = 'System time set to ' + datetime
            debug(lastMessage)
            return
          }

          const directError = directStderr.trim() || `exit code ${directCode}`
          if (!sudoFallbackEnabled) {
            lastMessage = `Failed to set system time: ${directError}. Enable sudo fallback in plugin settings, or set the setuid bit on /usr/bin/date (chmod u+s).`
            logError(lastMessage)
            return
          }

          debug(`Setting time directly failed (${directError}), trying with sudo...`)
          const sudoCommand = `if sudo -n date &> /dev/null ; then sudo ${setDate} ; else exit 3 ; fi`
          let sudoStderr = ''
          const sudoChild = require('child_process').spawn('sh', ['-c', sudoCommand])
          sudoChild.stderr.on('data', data => {
            sudoStderr += data.toString()
          })
          sudoChild.on('close', sudoCode => {
            if (sudoCode === 0) {
              count++
              lastMessage = 'System time set to ' + datetime + ' (using sudo)'
              debug(lastMessage)
            } else if (sudoCode === 3) {
              lastMessage = `Failed to set system time. Direct command failed (${directError}) and passwordless sudo is not available. Enable passwordless sudo for date, or set the setuid bit on /usr/bin/date (chmod u+s).`
              logError(lastMessage)
            } else {
              lastMessage = `Failed to set system time with sudo: ${sudoStderr.trim() || 'exit code ' + sudoCode}`
              logError(lastMessage)
            }
          })
        })
      })
    )
  }

  plugin.useNetworkTime = (options) => {
    if ( typeof options.preferNetworkTime !== 'undefined' && options.preferNetworkTime == true ){
      const chronyCmd = "chronyc sources 2> /dev/null | cut -c2 | grep -ce '-\|*'";
      try {
        validSources = require('child_process').execSync(chronyCmd,{timeout:500});
      } catch (e) {
        return false
      }
      if(validSources > 0 ){
        return true
      }
    }
    return false
  }

  plugin.stop = function () {
    plugin.unsubscribes.forEach(f => f())
  }

  return plugin
}
