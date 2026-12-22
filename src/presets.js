/**
 * StudyLens AI - Built-in Preset Content
 * Four curated study passages: Cellular Respiration, Neural Networks,
 * World War I Causes, Kinematics.
 * Works in Node.js and browser.
 */

(function (global) {
  'use strict';

  const PRESETS = {
    'cellular-respiration': {
      id: 'cellular-respiration',
      title: 'Cellular Respiration',
      subject: 'Biology',
      description: 'How cells convert glucose into ATP through glycolysis, the Krebs cycle, and oxidative phosphorylation.',
      text: `Cellular respiration is the metabolic process by which cells convert glucose into adenosine triphosphate (ATP), the primary energy currency of the cell. The process occurs in three main stages: glycolysis, the Krebs cycle, and oxidative phosphorylation.

Glycolysis takes place in the cytoplasm and breaks down one molecule of glucose into two molecules of pyruvate. This anaerobic process produces a net gain of two ATP molecules and two NADH molecules. Glycolysis does not require oxygen and is the first step in both aerobic and anaerobic respiration.

The Krebs cycle, also called the citric acid cycle, occurs in the mitochondrial matrix. Pyruvate is converted into acetyl-CoA before entering the cycle. Each turn of the Krebs cycle releases two molecules of carbon dioxide, three NADH, one FADH2, and one ATP. Because each glucose yields two pyruvate molecules, the cycle turns twice per glucose molecule.

Oxidative phosphorylation occurs across the inner mitochondrial membrane and produces the majority of ATP. The electron transport chain transfers electrons from NADH and FADH2 through a series of protein complexes. As electrons move down the chain, protons are pumped into the intermembrane space, creating an electrochemical gradient. ATP synthase uses this gradient to phosphorylate ADP into ATP. Oxygen serves as the final electron acceptor, combining with electrons and protons to form water.

When oxygen is absent, cells undergo fermentation. In lactic acid fermentation, pyruvate is reduced to lactate, regenerating NAD+ so glycolysis can continue. In alcoholic fermentation, pyruvate is converted to ethanol and carbon dioxide. Fermentation yields far less ATP than aerobic respiration because it only relies on glycolysis.

The efficiency of cellular respiration is remarkable. Complete aerobic oxidation of one glucose molecule theoretically yields up to 36 to 38 ATP molecules, though actual yields are closer to 30 to 32 due to proton leakage and transport costs. This process is essential for all eukaryotic life and is tightly regulated by feedback inhibition involving ATP and ADP levels.`,
    },

    'neural-networks': {
      id: 'neural-networks',
      title: 'Neural Networks',
      subject: 'Computer Science',
      description: 'How artificial neural networks learn through weighted connections, activation functions, and backpropagation.',
      text: `A neural network is a computational model inspired by the structure of the human brain. It consists of layers of interconnected nodes called neurons, where each connection has an associated weight. These weights are adjusted during training so the network can learn to map inputs to correct outputs.

The simplest neural network is the perceptron, introduced by Frank Rosenblatt in 1958. A perceptron takes multiple binary inputs, multiplies each by a weight, sums them, and applies a step function to produce a binary output. The perceptron can only learn linearly separable patterns, which limits its power.

Multi-layer perceptrons overcome this limitation by stacking layers between the input and output. Each neuron applies an activation function to its weighted input sum. Common activation functions include the sigmoid, which squashes values between zero and one; the hyperbolic tangent, which outputs between negative one and one; and the rectified linear unit (ReLU), which outputs the input if positive and zero otherwise. ReLU has become the default for deep networks because it mitigates the vanishing gradient problem.

Training a neural network relies on backpropagation, an algorithm that computes the gradient of the loss function with respect to each weight. The network makes a prediction, compares it to the true label using a loss function such as mean squared error or cross-entropy, and then propagates the error backward through the layers. Gradient descent updates each weight in the direction that reduces the loss. The learning rate controls the size of these updates.

Deep neural networks with many hidden layers have achieved breakthrough results in image recognition, natural language processing, and game playing. Convolutional neural networks use filters to detect spatial patterns in images. Recurrent neural networks maintain hidden state across time steps for sequential data. Transformers use self-attention mechanisms to weigh the importance of different input tokens, powering modern large language models.

Overfitting occurs when a network memorizes training data instead of learning general patterns. Regularization techniques such as dropout, weight decay, and early stopping combat overfitting. The bias-variance tradeoff describes the tension between a model that is too simple (high bias) and one that is too complex (high variance).`,
    },

    'wwi-causes': {
      id: 'wwi-causes',
      title: 'World War I Causes',
      subject: 'History',
      description: 'The complex web of militarism, alliances, imperialism, and nationalism that ignited the Great War in 1914.',
      text: `World War I began in 1914 after the assassination of Archduke Franz Ferdinand of Austria-Hungary, but the underlying causes stretched back decades. Historians often summarize the long-term causes with the acronym MAIN: Militarism, Alliances, Imperialism, and Nationalism.

Militarism refers to the glorification of military power and the arms race that consumed European powers before 1914. Germany and Britain competed fiercely to build the largest navies, while continental powers expanded their standing armies. General staffs developed elaborate mobilization plans that required rapid deployment, making war more likely once a crisis began.

The alliance system divided Europe into two armed camps. The Triple Alliance connected Germany, Austria-Hungary, and Italy in 1882. The Triple Entente linked France, Russia, and Britain by 1907. These alliances meant that a conflict between two nations could drag all the major powers into war. When Austria-Hungary declared war on Serbia, Russia mobilized to defend Serbia, Germany declared war on Russia and France, and Britain entered when Germany invaded neutral Belgium.

Imperialism intensified rivalries as European powers competed for colonies in Africa and Asia. The Scramble for Africa brought France and Germany to the brink of war over Morocco in 1905 and 1911. Colonial competition fostered distrust and pushed nations to strengthen their military alliances.

Nationalism destabilized the multi-ethnic empires of Europe. Slavic nationalism in the Balkans threatened Austria-Hungary, which ruled millions of Slavs. The Black Hand, a Serbian nationalist group, organized the assassination of Franz Ferdinand in Sarajevo on June 28, 1914. Austria-Hungary blamed Serbia and issued a harsh ultimatum.

The July Crisis escalated rapidly. Austria-Hungary declared war on Serbia on July 28, 1914. Russia mobilized in defense of Serbia. Germany declared war on Russia on August 1 and on France on August 3. Germany invaded Belgium as part of the Schlieffen Plan, prompting Britain to declare war on Germany on August 4. Within weeks, a regional conflict in the Balkans had become a global war.`,
    },

    kinematics: {
      id: 'kinematics',
      title: 'Kinematics',
      subject: 'Physics',
      description: 'The mathematics of motion: displacement, velocity, acceleration, and projectile trajectories.',
      text: `Kinematics is the branch of physics that describes motion without considering its causes. It quantifies position, velocity, and acceleration using mathematical relationships that allow precise prediction of how objects move.

Displacement is the change in position of an object, defined as the straight-line distance from the initial to the final position with direction. Distance, by contrast, is the total path length traveled and is always positive. Velocity is the rate of change of displacement with respect to time, making it a vector quantity. Speed is the magnitude of velocity and is a scalar.

Acceleration is the rate of change of velocity with respect to time. Constant acceleration allows the use of the three kinematic equations. The first equation states that final velocity equals initial velocity plus acceleration multiplied by time. The second equation states that displacement equals initial velocity times time plus one half acceleration times time squared. The third equation relates final velocity squared to initial velocity squared plus two times acceleration times displacement.

Free fall is motion under the influence of gravity alone, near the surface of the Earth. The acceleration due to gravity is approximately 9.8 meters per second squared downward. In the absence of air resistance, all objects fall at the same rate regardless of mass, as demonstrated by hammer and feather experiments on the Moon.

Projectile motion combines horizontal and vertical motion that are independent of each other. A projectile launched at an angle follows a parabolic trajectory. The horizontal component of velocity remains constant because no horizontal force acts on the projectile (ignoring air resistance). The vertical component changes due to gravitational acceleration. The maximum range occurs at a launch angle of 45 degrees when landing at the same elevation.

Relative motion depends on the reference frame of the observer. Velocities add vectorially when transforming between frames. A passenger walking toward the front of a moving train has a velocity relative to the ground equal to the sum of the train velocity and the walking velocity.`,
    },
  };

  function listPresets() {
    return Object.values(PRESETS).map(({ id, title, subject, description }) => ({
      id,
      title,
      subject,
      description,
    }));
  }

  function getPreset(id) {
    return PRESETS[id];
  }

  const Presets = { PRESETS, listPresets, getPreset };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Presets;
  } else {
    global.StudyLens = global.StudyLens || {};
    global.StudyLens.presets = Presets;
    Object.assign(global.StudyLens, Presets);
  }
})(typeof window !== 'undefined' ? window : globalThis);
