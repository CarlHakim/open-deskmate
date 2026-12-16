## The portable app is slow to open

Allow time for extraction on the first launch. Check free space on the Windows drive and avoid opening repeated copies. Use the [installer](/download/) for a regular installation.

## A model is missing or not responding

Test the connection under **Model & API settings**. Verify the selected account and the agent's model override. For Ollama, check that the local service is running and the model has been downloaded. For subscriptions, check provider limits and start a fresh chat after reconnecting.

## Build pauses before sending a request

Check the selected folder and the allowance indicator. Compare the estimate with the remaining tokens. If you choose to increase the allowance, resume from the pause controls. A provider quota may still prevent a request.

## The project preview is blank

Check the start command, port and first error in Runtime Logs. Open the recorded check and inspect the affected file before repeating a command that might already have changed something.

## A connector cannot reply

Check which agent receives messages for the saved account. Review the allowed sender, monitored conversation, mention requirements and agent permissions. Check **Activity** for the last attempt and delivery receipt before sending again. [Find your connector](/integrations/).

## Run diagnostics

Open **Settings → Doctor**, run diagnostics and review each warning or error. Run it again after changing a setting. If the problem persists, [report an issue](https://github.com/CarlHakim/open-deskmate/issues) with your app version, steps to reproduce and a redacted error message. Remove secrets and private file contents.
