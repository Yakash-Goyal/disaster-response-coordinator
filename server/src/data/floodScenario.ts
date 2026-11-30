import type { PlaceKey } from './chennaiPlaces';

/**
 * ONE-CLICK FLOOD SCENARIO (SRS 9): a burst of reports from across Chennai,
 * all queued at once so the next batch has to deal with a realistic surge.
 * All handles and texts are made up.
 *
 * It is designed to exercise every part of the pipeline:
 *   - clusters of reports about the same event (merging, report counts)
 *   - chatter that is not an emergency (skipped)
 *   - a road blockage (re-routing of moving units)
 *   - several food / water shortages close together (multi-stop truck trips)
 *   - two posts without GPS: one names a place (found from the text), one does
 *     not (goes to "Needs a location")
 * 0.001 degrees of latitude is about 110 metres.
 */
export interface ScenarioReport {
  handle: string;
  /** Omitted = no GPS, like most real social media posts. */
  place?: PlaceKey;
  dLat?: number;
  dLng?: number;
  text: string;
}

export const FLOOD_SCENARIO: ScenarioReport[] = [
  // Velachery: a large flood event, several reports
  { handle: '@velachery_block7', place: 'velachery', text: 'Velachery 100 Feet Road completely under water, chest deep near the bus stand. Two families trapped on the first floor, please send a boat' },
  { handle: '@velachery_aunty', place: 'velachery', dLat: 0.0006, dLng: 0.0004, text: 'Water entered all houses in our Velachery street, elderly people stranded, no way to get out' },
  { handle: '@vel_youth_club', place: 'velachery', dLat: -0.0004, dLng: 0.0007, text: 'Velachery: we can see people on rooftops waving for help. Water still rising' },

  // Saidapet: river overflow
  { handle: '@saidapet_resident', place: 'saidapet', text: 'Adyar river has overflowed into Saidapet, water rising fast in the low lying houses, children and elderly need rescue' },
  { handle: '@saidapet_market', place: 'saidapet', dLat: 0.0005, dLng: -0.0006, text: 'Saidapet market area flooded waist deep, people trapped inside shops' },

  // Mylapore: building collapse
  { handle: '@mylapore_watch', place: 'mylapore', text: 'An old two storey building collapsed in Mylapore after the rain. People are under the debris, we can hear voices' },
  { handle: '@mylapore_temple', place: 'mylapore', dLat: 0.0003, dLng: 0.0005, text: 'Building collapse near Mylapore tank, rescue team needed urgently, at least three people trapped' },

  // T. Nagar: fire
  { handle: '@tnagar_trader', place: 'tNagar', text: 'Fire in an electrical shop in T Nagar, thick black smoke, people running out of the complex' },

  // Medical emergencies
  { handle: '@kknagar_family', place: 'kkNagar', text: 'My mother is a heart patient and has chest pain, our KK Nagar street is flooded, no vehicle can reach us. Please send an ambulance' },
  { handle: '@porur_neighbour', place: 'porur', text: 'Man electrocuted near Porur junction, he is unconscious, please send an ambulance fast' },
  { handle: '@tambaram_helpline', place: 'tambaram', text: 'Pregnant woman in labour pain in Tambaram, roads waterlogged, need an ambulance immediately' },

  // Road blockages (a moving unit may need a new route)
  { handle: '@guindy_traffic', place: 'guindy', text: 'Huge tree fell across Guindy main road near the race course, road blocked completely, vehicles stuck on both sides' },
  { handle: '@kodambakkam_rider', place: 'kodambakkam', text: 'Kodambakkam bridge road blocked by a fallen tree and an electric pole, nobody can pass' },

  // Power
  { handle: '@ashoknagar_alert', place: 'ashokNagar', text: 'Live wire fallen into flood water on Ashok Nagar 4th Avenue, very dangerous, power must be cut' },
  { handle: '@perungudi_it', place: 'perungudi', text: 'Transformer exploded near Perungudi, no power in the whole area and sparks still coming' },

  // Food / water shortages close together in north Chennai (one truck trip)
  { handle: '@royapuram_fisher', place: 'royapuram', text: 'Royapuram fishermen colony has no food and no drinking water since yesterday, around 80 families' },
  { handle: '@washermanpet_camp', place: 'washermanpet', text: 'Washermanpet relief camp running out of food packets and drinking water, 200 people here' },
  { handle: '@tondiarpet_women', place: 'tondiarpet', text: 'Tondiarpet slum families without food and milk for children for two days, please send supplies' },
  { handle: '@vyasarpadi_help', place: 'vyasarpadi', text: 'Vyasarpadi: no drinking water, people are drinking flood water, need water cans urgently' },

  // South Chennai floods
  { handle: '@madipakkam_rwa', place: 'madipakkam', text: 'Madipakkam lake breach, water entering houses on many streets, families need to be evacuated' },
  { handle: '@pallikaranai_res', place: 'pallikaranai', text: 'Pallikaranai marsh overflowing into the colonies, knee deep water inside houses, bedridden patient needs to be shifted' },
  { handle: '@thoraipakkam_omr', place: 'thoraipakkam', text: 'Thoraipakkam OMR service road flooded, cars submerged, people stranded in apartments' },
  { handle: '@sholinganallur_res', place: 'sholinganallur', text: 'Sholinganallur: ground floor houses flooded, elderly couple trapped, please send rescue' },

  // North and west
  { handle: '@perambur_local', place: 'perambur', text: 'Perambur railway subway waterlogged, an auto is stuck inside with passengers' },
  { handle: '@annanagar_tower', place: 'annaNagar', text: 'Anna Nagar 3rd Avenue flooded, water entering basements, two cars submerged' },
  { handle: '@koyambedu_market', place: 'koyambedu', text: 'Koyambedu market flooded, vendors trapped with their goods, water rising' },
  { handle: '@ambattur_estate', place: 'ambattur', text: 'Ambattur industrial estate: wall of a factory collapsed in the rain, workers injured' },
  { handle: '@chromepet_res', place: 'chromepet', text: 'Chromepet: houses near the lake flooded, people moved to terraces, need food and water' },

  // Repeats from a different angle (merging)
  { handle: '@saidapet_volunteer2', place: 'saidapet', dLat: -0.0007, dLng: 0.0003, text: 'Saidapet low lying area: at least 15 families on rooftops, please send boats' },
  { handle: '@tnagar_customer', place: 'tNagar', dLat: 0.0004, dLng: -0.0005, text: 'Fire still burning near Ranganathan Street T Nagar, fire service not here yet' },

  // Not emergencies (should be skipped)
  { handle: '@chennai_memes', place: 'egmore', text: 'Chennai rains again! Time for hot bajji and filter coffee #ChennaiRains' },
  { handle: '@weather_buff', place: 'nungambakkam', text: 'Nungambakkam recorded heavy rainfall today, interesting cloud patterns over the city' },
  { handle: '@news_bot', place: 'adyar', text: 'Schools in several districts closed tomorrow due to rain, says the collector' },

  // No GPS: one names a place, one does not
  { handle: '@mudichur_resident', text: 'Water entered houses near Mudichur, families stuck on rooftops, please send boats #ChennaiFloods' },
  { handle: '@worried_son', text: 'My parents are trapped in their flooded house and the water is rising, they cannot walk. Please help!' },

  // Besant Nagar: medical
  { handle: '@besantnagar_walk', place: 'besantNagar', text: 'Besant Nagar: a boy was swept away by flood water and pulled out, he is not breathing properly, need ambulance' },
];
