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
        title: 'Use sudo when setting the time',
        default: true
      },
      preferNetworkTime: {
        type: 'boolean',
        title: 'Set system time only if no other source is available (only chrony detected)',
        default: true
      }
    }
  })

  let count = 0
  let lastMessage = ''
  plugin.statusMessage = function () {
    return `${lastMessage} ${count > 0 ? '- system time set ' + count + ' times' : ''}`
  }

  plugin.start = function (options) {
    options = options || {}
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
        } else {
          if( ! plugin.useNetworkTime(options) ){
            const useSudo = typeof options.sudo === 'undefined' || options.sudo
            plugin.setDate(datetime, useSudo, function (err) {
              if (!err) {
                count++
                lastMessage = 'System time set to ' + datetime
                debug(lastMessage)
              } else {
                lastMessage = err.message
                logError(lastMessage)
              }
            })
          }
        }
      })
    )
  }

  plugin.setDate = (datetime, useSudo, done) => {
    plugin.runDateCommand(datetime, false, function (err) {
      if (!err) {
        done()
      } else if (useSudo) {
        plugin.runDateCommand(datetime, true, function (sudoErr) {
          if (!sudoErr) {
            done()
          } else {
            done(
              new Error(
                'Could not set system time without sudo or with passwordless sudo. ' +
                  'Configure passwordless sudo for date, set the setuid bit on date, or disable sudo fallback. ' +
                  `date error: ${err.message}. sudo error: ${sudoErr.message}`
              )
            )
          }
        })
      } else {
        done(
          new Error(
            'Could not set system time without sudo. ' +
              'Enable sudo fallback with passwordless sudo for date, or set the setuid bit on date. ' +
              `date error: ${err.message}`
          )
        )
      }
    })
  }

  plugin.runDateCommand = (datetime, useSudo, done) => {
    const args = ['date', '--iso-8601', '-u', '-s', datetime]
    const command = useSudo ? 'sudo' : args.shift()
    const commandArgs = useSudo ? ['-n'].concat(args) : args
    let stderr = ''
    const child = require('child_process').spawn(command, commandArgs)

    child.stderr.on('data', function (data) {
      stderr += data.toString()
    })
    child.on('error', done)
    child.on('exit', function (code) {
      if (code === 0) {
        done()
      } else {
        done(
          new Error(
            `${command} exited with status ${code}` +
              (stderr ? `: ${stderr.trim()}` : '')
          )
        )
      }
    })
  }

  plugin.useNetworkTime = (options) => {
    options = options || {}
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
