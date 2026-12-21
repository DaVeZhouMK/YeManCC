import {publisherInputs,runPublisher} from './fixtures/monitor_top_string.mjs';
const input=publisherInputs(true);
runPublisher(input,'text_serializer',input.generated,execute=>execute().value);
