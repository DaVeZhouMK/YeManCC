import {publisherInputs,runPublisher} from './fixtures/monitor_top_string.mjs';
const input=publisherInputs(false);
runPublisher(input,'string_reuse',input.generated,execute=>execute().value);
