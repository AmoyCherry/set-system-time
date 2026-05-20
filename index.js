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

  const getDateCommand = datetime => ({
    command: 'date',
    args: ['--iso-8601', '-u', '-s', datetime],
    label: 'date'
  })

  const getSudoDateCommand = datetime => ({
    command: 'sudo',
    args: ['-n', 'date', '--iso-8601', '-u', '-s', datetime],
    label: 'sudo date'
  })

  const formatErrors = results => {
    return results
      .map(result => {
        const error = result.error || `exited with code ${result.code}`
        return `${result.label}: ${error}`
      })
      .join('; ')
  }

  const getFailureMessage = (results, useSudo) => {
    const errors = formatErrors(results)
    if (useSudo) {
      return (
        'Could not set system time without sudo or with passwordless sudo. ' +
        'Either set the setuid bit on date (for example chmod u+s /usr/bin/date) ' +
        'or configure passwordless sudo for date. ' +
        (errors ? `Errors: ${errors}` : '')
      )
    }
    return (
      'Could not set system time without sudo. ' +
      'Either set the setuid bit on date (for example chmod u+s /usr/bin/date) ' +
      'or enable sudo fallback and configure passwordless sudo for date. ' +
      (errors ? `Errors: ${errors}` : '')
    )
  }

  const runCommand = (cmd, callback) => {
    const child = require('child_process').spawn(cmd.command, cmd.args)
    let stderr = ''
    let done = false
    const finish = result => {
      if (done) {
        return
      }
      done = true
      callback(result)
    }
    child.stderr.on('data', function (data) {
      stderr += data.toString()
    })
    child.on('error', err => {
      finish({
        label: cmd.label,
        code: -1,
        error: err.message
      })
    })
    child.on('exit', value => {
      finish({
        label: cmd.label,
        code: value,
        error: stderr.trim()
      })
    })
  }

  const setSystemTime = (datetime, useSudo, callback) => {
    const results = []
    runCommand(getDateCommand(datetime), dateResult => {
      results.push(dateResult)
      if (dateResult.code === 0) {
        callback()
        return
      }
      if (!useSudo) {
        callback(getFailureMessage(results, useSudo))
        return
      }
      runCommand(getSudoDateCommand(datetime), sudoResult => {
        results.push(sudoResult)
        if (sudoResult.code === 0) {
          callback()
          return
        }
        callback(getFailureMessage(results, useSudo))
      })
    })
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
        } else {
          if( ! plugin.useNetworkTime(options) ){
            const useSudo = !options || typeof options.sudo === 'undefined' || options.sudo
            setSystemTime(datetime, useSudo, err => {
              if (!err) {
                count++
                lastMessage = 'System time set to ' + datetime
                debug(lastMessage)
              } else {
                lastMessage = err
                logError(lastMessage)
              }
            })
          }
        }
      })
    )
  }

  plugin.useNetworkTime = (options) => {
    if ( options && typeof options.preferNetworkTime !== 'undefined' && options.preferNetworkTime == true ){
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
